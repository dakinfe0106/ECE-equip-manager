from django.db import transaction

from .models import Asset, Category, EquipmentType

ASSET_ON_LOAN = "This asset has an active loan and can't be retired."
ASSET_IN_MAINTENANCE = "Complete its maintenance and choose Retire Asset."
NOT_AVAILABLE = "Only available assets can be retired."
NOT_RETIRED = "Only retired assets can be reactivated."
ALREADY_ACTIVE = "This asset is already active."
ASSET_CANNOT_BE_ARCHIVED = "Only available or retired assets can be archived."
ASSET_NOT_ARCHIVED = "Only archived assets can be restored."
TYPE_ARCHIVED = "Restore the equipment type before restoring this asset."
CATEGORY_ARCHIVED = "Restore the category before restoring this asset."
CATEGORY_ALREADY_ARCHIVED = "This category is already archived."
CATEGORY_NOT_ARCHIVED = "This category is not archived."
TYPE_ALREADY_ARCHIVED = "This equipment type is already archived."
TYPE_NOT_ARCHIVED = "This equipment type is not archived."
TYPE_CATEGORY_ARCHIVED = "Restore the category before restoring this equipment type."


class AssetLifecycleRuleError(Exception):
    def __init__(self, detail: dict[str, str]):
        self.detail = detail
        super().__init__(str(detail))


class TaxonomyLifecycleRuleError(Exception):
    def __init__(self, detail: dict[str, str]):
        self.detail = detail
        super().__init__(str(detail))


@transaction.atomic
def archive_category(*, category_id: int) -> Category:
    category = Category.objects.select_for_update(of=("self",)).get(pk=category_id)
    if category.is_deleted:
        raise TaxonomyLifecycleRuleError({"detail": CATEGORY_ALREADY_ARCHIVED})

    active_type_count = EquipmentType.objects.filter(
        category_id=category.pk,
        is_deleted=False,
    ).count()
    if active_type_count:
        noun = "equipment type" if active_type_count == 1 else "equipment types"
        raise TaxonomyLifecycleRuleError(
            {
                "detail": (
                    f"Archive blocked: this category has {active_type_count} active "
                    f"{noun}. Archive each type first."
                )
            }
        )

    category.is_deleted = True
    category.save(update_fields=("is_deleted",))
    return category


@transaction.atomic
def restore_category(*, category_id: int) -> Category:
    category = Category.objects.select_for_update(of=("self",)).get(pk=category_id)
    if not category.is_deleted:
        raise TaxonomyLifecycleRuleError({"detail": CATEGORY_NOT_ARCHIVED})

    category.is_deleted = False
    category.save(update_fields=("is_deleted",))
    return category


@transaction.atomic
def archive_equipment_type(*, type_id: int) -> EquipmentType:
    equipment_type = EquipmentType.objects.select_for_update(of=("self",)).get(
        pk=type_id
    )
    if equipment_type.is_deleted:
        raise TaxonomyLifecycleRuleError({"detail": TYPE_ALREADY_ARCHIVED})

    active_asset_count = Asset.objects.filter(
        type_id=equipment_type.pk,
        is_deleted=False,
    ).count()
    if active_asset_count:
        noun = "asset" if active_asset_count == 1 else "assets"
        raise TaxonomyLifecycleRuleError(
            {
                "detail": (
                    f"Archive blocked: this equipment type has {active_asset_count} "
                    f"active {noun}, including retired assets. Archive each asset first."
                )
            }
        )

    equipment_type.is_deleted = True
    equipment_type.save(update_fields=("is_deleted",))
    return equipment_type


@transaction.atomic
def restore_equipment_type(*, type_id: int) -> EquipmentType:
    category_id = EquipmentType.objects.values_list("category_id", flat=True).get(
        pk=type_id
    )
    category = Category.objects.select_for_update(of=("self",)).get(pk=category_id)
    equipment_type = EquipmentType.objects.select_for_update(of=("self",)).get(
        pk=type_id
    )

    if category.is_deleted:
        raise TaxonomyLifecycleRuleError({"detail": TYPE_CATEGORY_ARCHIVED})
    if not equipment_type.is_deleted:
        raise TaxonomyLifecycleRuleError({"detail": TYPE_NOT_ARCHIVED})

    equipment_type.is_deleted = False
    equipment_type.save(update_fields=("is_deleted",))
    return equipment_type


def _locked_active_asset(asset_id: int) -> Asset:
    """Lock and return a non-archived asset; raises Asset.DoesNotExist otherwise."""
    return (
        Asset.objects.select_for_update(of=("self",))
        .select_related("type__category")
        .filter(
            is_deleted=False,
            type__is_deleted=False,
            type__category__is_deleted=False,
        )
        .get(pk=asset_id)
    )


@transaction.atomic
def retire_asset(*, asset_id: int) -> Asset:
    asset = _locked_active_asset(asset_id)

    if (
        asset.status == Asset.Status.ON_LOAN
        or asset.loan_set.filter(actual_return_date__isnull=True).exists()
    ):
        raise AssetLifecycleRuleError({"status": ASSET_ON_LOAN})
    if (
        asset.status == Asset.Status.UNDER_MAINTENANCE
        or asset.maintenance_records.filter(end_date__isnull=True).exists()
    ):
        raise AssetLifecycleRuleError({"status": ASSET_IN_MAINTENANCE})
    if asset.status != Asset.Status.AVAILABLE:
        raise AssetLifecycleRuleError({"status": NOT_AVAILABLE})

    asset.status = Asset.Status.RETIRED
    asset.save(update_fields=("status",))
    return asset


@transaction.atomic
def reactivate_asset(*, asset_id: int) -> Asset:
    asset = _locked_active_asset(asset_id)

    if asset.status != Asset.Status.RETIRED:
        raise AssetLifecycleRuleError({"status": NOT_RETIRED})

    asset.status = Asset.Status.AVAILABLE
    asset.save(update_fields=("status",))
    return asset


@transaction.atomic
def archive_asset(*, asset_id: int) -> Asset:
    asset = _locked_active_asset(asset_id)

    if (
        asset.status == Asset.Status.ON_LOAN
        or asset.loan_set.filter(actual_return_date__isnull=True).exists()
    ):
        raise AssetLifecycleRuleError({"status": ASSET_ON_LOAN})
    if (
        asset.status == Asset.Status.UNDER_MAINTENANCE
        or asset.maintenance_records.filter(end_date__isnull=True).exists()
    ):
        raise AssetLifecycleRuleError({"status": ASSET_IN_MAINTENANCE})
    if asset.status not in (Asset.Status.AVAILABLE, Asset.Status.RETIRED):
        raise AssetLifecycleRuleError({"status": ASSET_CANNOT_BE_ARCHIVED})

    asset.is_deleted = True
    asset.save(update_fields=("is_deleted",))
    return asset


@transaction.atomic
def restore_asset(*, asset_id: int) -> Asset:
    asset = (
        Asset.objects.select_for_update(of=("self",))
        .select_related("type__category")
        .get(pk=asset_id)
    )

    if not asset.is_deleted:
        raise AssetLifecycleRuleError({"detail": ALREADY_ACTIVE})
    if asset.type.is_deleted:
        raise AssetLifecycleRuleError({"detail": TYPE_ARCHIVED})
    if asset.type.category.is_deleted:
        raise AssetLifecycleRuleError({"detail": CATEGORY_ARCHIVED})

    asset.is_deleted = False
    asset.save(update_fields=("is_deleted",))
    return asset
