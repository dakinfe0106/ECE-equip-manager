
from django.conf import settings
from django.db import models
from django.db.models import CheckConstraint, Q, UniqueConstraint
from django.db.models.functions import Trim
from django.utils import timezone

from equipmanager.text import normalize_text
from inventory.models import Asset, Certification


class Borrower(models.Model):
    borrower_id = models.AutoField(primary_key=True)
    display_name = models.CharField(max_length=255, blank=True, default="")
    first_name = models.CharField(max_length=255, blank=True, default="")
    last_name = models.CharField(max_length=255, blank=True, default="")
    unb_id = models.CharField(max_length=100)
    negligent_damage_flag = models.BooleanField(default=False)
    is_deleted = models.BooleanField(default=False)
    is_manual_enrollment = models.BooleanField(default=True)
    certifications = models.ManyToManyField(
        Certification,
        through="BorrowerCertification",
        related_name="borrowers",
    )

    class Meta:
        constraints = (
            UniqueConstraint(
                fields=("unb_id",),
                name="lending_borrower_unb_id_unique",
            ),
            CheckConstraint(
                condition=Q(first_name=Trim("first_name"))
                & (Q(is_manual_enrollment=False) | ~Q(first_name="")),
                name="lending_borrower_first_name_trimmed_nonempty",
            ),
            CheckConstraint(
                condition=Q(unb_id=Trim("unb_id")) & ~Q(unb_id=""),
                name="lending_borrower_unb_id_trimmed_nonempty",
            ),
            CheckConstraint(
                condition=Q(display_name=Trim("display_name")),
                name="lending_borrower_display_name_trimmed",
            ),
        )

    def save(self, *args, **kwargs):
        self.display_name = normalize_text(self.display_name)
        self.first_name = normalize_text(self.first_name)
        self.last_name = normalize_text(self.last_name)
        self.unb_id = normalize_text(self.unb_id)
        super().save(*args, **kwargs)

    def __str__(self):
        return borrower_display_name(self)


class BorrowerCertification(models.Model):
    pk = models.CompositePrimaryKey("borrower", "certification")
    borrower = models.ForeignKey(
        Borrower,
        db_column="borrower_id",
        on_delete=models.PROTECT,
        related_name="borrower_certifications",
    )
    certification = models.ForeignKey(
        Certification,
        db_column="certification_id",
        on_delete=models.PROTECT,
        related_name="borrower_certifications",
    )


class Loan(models.Model):
    class ReturnCondition(models.TextChoices):
        INTACT = "Intact", "Intact"
        DAMAGED = "Damaged", "Damaged"

    loan_id = models.AutoField(primary_key=True)
    asset = models.ForeignKey("inventory.Asset", on_delete=models.PROTECT)
    borrower = models.ForeignKey(Borrower, on_delete=models.PROTECT)
    checkout_date = models.DateField()
    expected_return_date = models.DateField()
    actual_return_date = models.DateField(null=True, blank=True)
    return_condition = models.CharField(
        max_length=20,
        choices=ReturnCondition.choices,
        null=True,
        blank=True,
    )

    class Meta:
        constraints = (
            CheckConstraint(
                condition=Q(expected_return_date__gte=models.F("checkout_date")),
                name="lending_loan_expected_date_order",
            ),
            CheckConstraint(
                condition=Q(actual_return_date__isnull=True)
                | Q(actual_return_date__gte=models.F("checkout_date")),
                name="lending_loan_actual_date_order",
            ),
            CheckConstraint(
                condition=(
                    Q(actual_return_date__isnull=True)
                    & Q(return_condition__isnull=True)
                )
                | (
                    Q(actual_return_date__isnull=False)
                    & Q(return_condition__isnull=False)
                ),
                name="lending_loan_return_complete",
            ),
            CheckConstraint(
                condition=Q(return_condition__isnull=True)
                | Q(return_condition__in=["Intact", "Damaged"]),
                name="lending_loan_return_condition_valid",
            ),
            UniqueConstraint(
                fields=("asset",),
                condition=Q(actual_return_date__isnull=True),
                name="lending_loan_one_open_loan_per_asset",
            ),
        )


class AnnualBorrowerRoster(models.Model):
    annual_borrower_roster_id = models.AutoField(primary_key=True)
    year = models.PositiveSmallIntegerField(unique=True)
    imported_at = models.DateTimeField(default=timezone.now)
    imported_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="annual_borrower_rosters",
    )
    is_current = models.BooleanField(default=True)

    class Meta:
        constraints = (
            CheckConstraint(
                condition=Q(year__gte=1000, year__lte=9999),
                name="lending_annual_borrower_roster_year_valid",
            ),
            UniqueConstraint(
                fields=("is_current",),
                condition=Q(is_current=True),
                name="lending_one_current_borrower_roster",
            ),
        )


class AnnualBorrowerRosterEntry(models.Model):
    annual_borrower_roster_entry_id = models.AutoField(primary_key=True)
    annual_roster = models.ForeignKey(
        AnnualBorrowerRoster,
        on_delete=models.PROTECT,
        related_name="entries",
    )
    borrower = models.ForeignKey(
        Borrower,
        on_delete=models.PROTECT,
        related_name="annual_roster_entries",
    )
    username = models.CharField(max_length=255)

    class Meta:
        constraints = (
            UniqueConstraint(
                fields=("annual_roster", "borrower"),
                name="lending_annual_roster_borrower_unique",
            ),
            CheckConstraint(
                condition=Q(username=Trim("username")) & ~Q(username=""),
                name="lending_annual_roster_username_trimmed_nonempty",
            ),
        )

    def save(self, *args, **kwargs):
        self.username = normalize_text(self.username)
        super().save(*args, **kwargs)


def borrower_display_name(borrower, *, imported_username=None):
    display_name = borrower.display_name.strip()
    if display_name:
        return display_name

    existing_name = f"{borrower.first_name} {borrower.last_name}".strip()
    if existing_name:
        return existing_name

    if imported_username is None:
        imported_username = (
            AnnualBorrowerRosterEntry.objects.filter(borrower=borrower)
            .order_by("-annual_roster__year")
            .values_list("username", flat=True)
            .first()
        )
    return imported_username or ""


class DamageFlag(models.Model):
    class Status(models.TextChoices):
        UNRESOLVED = "unresolved", "Unresolved"
        RESOLVED = "resolved", "Resolved"

    damage_flag_id = models.AutoField(primary_key=True)
    borrower = models.ForeignKey(
        Borrower,
        db_column="borrower_id",
        on_delete=models.PROTECT,
        related_name="damage_flags",
    )
    asset = models.ForeignKey(
        Asset,
        db_column="asset_id",
        on_delete=models.PROTECT,
        related_name="damage_flags",
    )
    incident_date = models.DateField()
    reason = models.CharField(max_length=1000)
    notes = models.TextField(blank=True, default="")
    status = models.CharField(
        max_length=12,
        choices=Status.choices,
        default=Status.UNRESOLVED,
    )
    reviewed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="reviewed_damage_flags",
    )
    reviewed_at = models.DateTimeField()
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    resolved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="resolved_damage_flags",
    )
    resolved_at = models.DateTimeField(null=True, blank=True)
    resolution_reason = models.CharField(
        max_length=1000,
        blank=True,
        default="",
    )

    class Meta:
        constraints = (
            CheckConstraint(
                condition=Q(reason=Trim("reason")) & ~Q(reason=""),
                name="lending_damage_flag_reason_nonempty",
            ),
            CheckConstraint(
                condition=Q(status__in=("unresolved", "resolved")),
                name="lending_damage_flag_status_valid",
            ),
            CheckConstraint(
                condition=(
                    Q(
                        status="unresolved",
                        resolved_by__isnull=True,
                        resolved_at__isnull=True,
                        resolution_reason="",
                    )
                    | (
                        Q(
                            status="resolved",
                            resolved_by__isnull=False,
                            resolved_at__isnull=False,
                        )
                        & Q(resolution_reason=Trim("resolution_reason"))
                        & ~Q(resolution_reason="")
                    )
                ),
                name="lending_damage_flag_resolution_complete",
            ),
        )

    def save(self, *args, **kwargs):
        self.reason = normalize_text(self.reason)
        self.notes = normalize_text(self.notes)
        self.resolution_reason = normalize_text(self.resolution_reason)
        super().save(*args, **kwargs)

    def __str__(self):
        return (
            f"Damage flag {self.damage_flag_id} "
            f"for borrower {self.borrower_id}"
        )


class DamageFlagEditAudit(models.Model):
    damage_flag_edit_audit_id = models.AutoField(primary_key=True)
    damage_flag = models.ForeignKey(
        DamageFlag,
        db_column="damage_flag_id",
        on_delete=models.PROTECT,
        related_name="edit_history",
    )
    edited_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="damage_flag_edits",
    )
    edited_at = models.DateTimeField(auto_now_add=True)
    changed_fields = models.JSONField()

    def __str__(self):
        return (
            f"Edit audit {self.damage_flag_edit_audit_id} "
            f"for damage flag {self.damage_flag_id}"
        )