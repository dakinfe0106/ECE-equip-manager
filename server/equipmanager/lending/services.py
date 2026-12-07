from django.db import IntegrityError, transaction
from django.utils import timezone

from inventory.models import Asset

from .models import (
    AnnualBorrowerRosterEntry,
    Borrower,
    DamageFlag,
    DamageFlagEditAudit,
    Loan,
)


class CheckoutRuleError(Exception):
    def __init__(self, field, message):
        self.errors = {field: message}
        super().__init__(message)


@transaction.atomic
def checkout_asset(*, asset_id, borrower_id, expected_return_date):
    # Damage-flag services lock this same row before changing standing.
    # Always take the borrower lock before the asset lock.
    borrower = Borrower.objects.select_for_update().get(pk=borrower_id)
    if borrower.is_deleted:
        raise CheckoutRuleError("borrower_id", "This borrower is not active.")
    if not AnnualBorrowerRosterEntry.objects.filter(
        annual_roster__is_current=True,
        borrower=borrower,
    ).exists():
        raise CheckoutRuleError(
            "borrower_id",
            "This borrower is not authorized by the current annual list.",
        )
    asset = (
        Asset.objects.select_for_update(of=("self",))
        .select_related("type__category")
        .get(pk=asset_id)
    )
    if (
        asset.is_deleted
        or asset.type.is_deleted
        or asset.type.category.is_deleted
        or asset.status != Asset.Status.AVAILABLE
    ):
        raise CheckoutRuleError("asset_id", "This asset is not available for checkout.")
    if Loan.objects.filter(asset=asset, actual_return_date__isnull=True).exists():
        raise CheckoutRuleError("asset_id", "This asset already has an open loan.")

    today = timezone.localdate()
    if expected_return_date < today:
        raise CheckoutRuleError(
            "expected_return_date", "Must be on or after the checkout date."
        )
    if Loan.objects.filter(
        borrower=borrower, actual_return_date__isnull=True,
        expected_return_date__lt=today,
    ).exists():
        raise CheckoutRuleError("borrower_id", "This borrower has overdue equipment.")
    if not damage_flag_summary(borrower=borrower)["damage_eligible"]:
        raise CheckoutRuleError(
            "borrower_id", "This borrower has three or more unresolved reviewed damage flags."
        )

    required_certifications = list(asset.type.certifications.all())
    required_certification_ids = {
        certification.certification_id for certification in required_certifications
    }
    assigned_certification_ids = set(
        borrower.certifications.filter(
            certification_id__in=required_certification_ids
        ).values_list("certification_id", flat=True)
    )
    missing_certification_names = [
        certification.name
        for certification in required_certifications
        if certification.certification_id not in assigned_certification_ids
    ]
    if missing_certification_names:
        names = ", ".join(missing_certification_names)
        raise CheckoutRuleError(
            "borrower_id",
            f"This borrower is missing required certifications: {names}.",
        )

    # A savepoint keeps the outer transaction usable when identifying a race.
    try:
        with transaction.atomic():
            loan = Loan.objects.create(
                asset=asset, borrower=borrower, checkout_date=today,
                expected_return_date=expected_return_date,
            )
    except IntegrityError as error:
        constraint = getattr(getattr(error.__cause__, "diag", None), "constraint_name", None)
        if constraint != "lending_loan_one_open_loan_per_asset":
            raise
        raise CheckoutRuleError(
            "asset_id", "This asset already has an open loan."
        ) from error
    asset.status = Asset.Status.ON_LOAN
    asset.save(update_fields=["status"])
    return loan


class LoanExtensionRuleError(Exception):
    def __init__(self, field, message):
        self.errors = {field: message}
        super().__init__(message)


class LoanReturnRuleError(Exception):
    def __init__(self, field, message):
        self.errors = {field: message}
        super().__init__(message)


@transaction.atomic
def extend_loan(*, loan_id, expected_return_date):
    loan = (
        Loan.objects.select_for_update(of=("self",))
        .select_related("asset", "borrower")
        .get(pk=loan_id)
    )

    if loan.actual_return_date is not None:
        raise LoanExtensionRuleError(
            "expected_return_date",
            "Returned loans cannot be extended.",
        )

    today = timezone.localdate()

    if loan.expected_return_date < today:
        raise LoanExtensionRuleError(
            "expected_return_date",
            "Overdue loans cannot be extended.",
        )

    if expected_return_date <= loan.expected_return_date:
        raise LoanExtensionRuleError(
            "expected_return_date",
            "The new return date must be later than the current expected return date.",
        )

    loan.expected_return_date = expected_return_date
    loan.save(update_fields=["expected_return_date"])
    return loan


@transaction.atomic
def return_loan(*, loan_id, actual_return_date, return_condition):
    loan = Loan.objects.select_for_update().get(pk=loan_id)

    if loan.actual_return_date is not None:
        raise LoanReturnRuleError(
            "actual_return_date",
            "This loan has already been returned.",
        )

    if actual_return_date < loan.checkout_date:
        raise LoanReturnRuleError(
            "actual_return_date",
            "Must be on or after the checkout date.",
        )

    if actual_return_date > timezone.localdate():
        raise LoanReturnRuleError(
            "actual_return_date",
            "Return date cannot be in the future.",
        )

    if return_condition not in Loan.ReturnCondition.values:
        raise LoanReturnRuleError(
            "return_condition",
            "Select a valid return condition.",
        )

    asset = Asset.objects.select_for_update().get(pk=loan.asset_id)

    loan.actual_return_date = actual_return_date
    loan.return_condition = return_condition
    loan.save(update_fields=["actual_return_date", "return_condition"])

    asset.status = (
        Asset.Status.UNDER_MAINTENANCE
        if return_condition == Loan.ReturnCondition.DAMAGED
        else Asset.Status.AVAILABLE
    )
    asset.save(update_fields=["status"])

    loan.asset = asset
    return loan

class DamageFlagRuleError(Exception):
    def __init__(self, field, message):
        self.errors = {field: message}
        super().__init__(message)


def damage_warning_level_for_count(unresolved_count):
    if unresolved_count == 0:
        return "no_warning"
    if unresolved_count == 1:
        return "first_warning"
    if unresolved_count == 2:
        return "final_warning"
    return "ineligible"


def borrower_restriction_status(
    *, unresolved_damage_flag_count, has_overdue_loan, is_annual_authorized
):
    if has_overdue_loan is True:
        standing = "overdue"
    elif has_overdue_loan is None or unresolved_damage_flag_count is None:
        standing = "not_available"
    elif unresolved_damage_flag_count >= 3:
        standing = "restricted"
    elif unresolved_damage_flag_count == 2:
        standing = "final_warning"
    elif unresolved_damage_flag_count == 1:
        standing = "first_warning"
    else:
        standing = "good_standing"

    has_known_restriction = (
        has_overdue_loan is True
        or (
            unresolved_damage_flag_count is not None
            and unresolved_damage_flag_count >= 3
        )
        or is_annual_authorized is False
    )
    if has_known_restriction:
        eligibility_status = "ineligible"
    elif (
        unresolved_damage_flag_count is None
        or has_overdue_loan is None
        or is_annual_authorized is None
    ):
        eligibility_status = "unavailable"
    else:
        eligibility_status = "eligible"

    return {
        "eligibility_status": eligibility_status,
        "standing": standing,
    }


def borrower_restriction_summary(*, borrower, today=None):
    today = today or timezone.localdate()
    unresolved_count = borrower.damage_flags.filter(
        status=DamageFlag.Status.UNRESOLVED,
        reviewed_at__isnull=False,
    ).count()
    has_overdue_loan = Loan.objects.filter(
        borrower=borrower,
        actual_return_date__isnull=True,
        expected_return_date__lt=today,
    ).exists()
    is_annual_authorized = AnnualBorrowerRosterEntry.objects.filter(
        annual_roster__is_current=True,
        borrower=borrower,
    ).exists()
    return borrower_restriction_status(
        unresolved_damage_flag_count=unresolved_count,
        has_overdue_loan=has_overdue_loan,
        is_annual_authorized=is_annual_authorized,
    )


def damage_flag_summary(*, borrower):
    unresolved_count = borrower.damage_flags.filter(
        status=DamageFlag.Status.UNRESOLVED,
        reviewed_at__isnull=False,
    ).count()
    return {
        "unresolved_count": unresolved_count,
        "warning_level": damage_warning_level_for_count(unresolved_count),
        "damage_eligible": unresolved_count < 3,
    }


@transaction.atomic
def record_damage_flag(*, borrower_id, technician, data):
    borrower = Borrower.objects.select_for_update().get(
        borrower_id=borrower_id,
        is_deleted=False,
    )
    data = dict(data)
    reviewed = data.pop("reviewed")
    if reviewed is not True:
        raise DamageFlagRuleError("reviewed", "The incident must be reviewed before it can be recorded.")

    flag = DamageFlag.objects.create(
        borrower=borrower,
        reviewed_by=technician,
        reviewed_at=timezone.now(),
        **data,
    )
    return flag, damage_flag_summary(borrower=borrower)


@transaction.atomic
def update_damage_flag(*, borrower_id, damage_flag_id, technician, data):
    borrower = Borrower.objects.select_for_update().get(
        borrower_id=borrower_id,
        is_deleted=False,
    )
    flag = (
        DamageFlag.objects.select_for_update(of=("self",))
        .select_related("asset", "borrower", "reviewed_by", "resolved_by")
        .get(
            damage_flag_id=damage_flag_id,
            borrower=borrower,
        )
    )

    field_names = {
        "asset": "equipment_id",
        "incident_date": "incident_date",
        "reason": "reason",
        "notes": "notes",
    }
    changed_fields = []
    for field, value in data.items():
        if getattr(flag, f"{field}_id", None) == getattr(value, "pk", None) and field == "asset":
            continue
        if field != "asset" and getattr(flag, field) == value:
            continue
        setattr(flag, field, value)
        changed_fields.append(field_names[field])

    if changed_fields:
        flag.save()
        DamageFlagEditAudit.objects.create(
            damage_flag=flag,
            edited_by=technician,
            changed_fields=changed_fields,
        )

    return flag, damage_flag_summary(borrower=borrower)


@transaction.atomic
def resolve_damage_flag(*, borrower_id, damage_flag_id, technician, resolution_reason):
    borrower = Borrower.objects.select_for_update().get(
        borrower_id=borrower_id,
        is_deleted=False,
    )
    flag = (
        DamageFlag.objects.select_for_update(of=("self",))
        .select_related("asset", "borrower", "reviewed_by", "resolved_by")
        .get(
            damage_flag_id=damage_flag_id,
            borrower=borrower,
        )
    )
    if flag.status != DamageFlag.Status.UNRESOLVED:
        raise DamageFlagRuleError("detail", "This damage flag has already been resolved.")

    flag.status = DamageFlag.Status.RESOLVED
    flag.resolved_by = technician
    flag.resolved_at = timezone.now()
    flag.resolution_reason = resolution_reason
    flag.save()
    return flag, damage_flag_summary(borrower=borrower)
