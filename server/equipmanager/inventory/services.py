from django.db import transaction

from .models import Asset

ASSET_ON_LOAN = "This asset has an active loan and can't be retired."
ASSET_IN_MAINTENANCE = "Complete its maintenance and choose Retire Asset."
NOT_AVAILABLE = "Only available assets can be retired."
NOT_RETIRED = "Only retired assets can be reactivated."


class AssetLifecycleRuleError(Exception):
    def __init__(self, detail: dict[str, str]):
        self.detail = detail
        super().__init__(str(detail))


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
