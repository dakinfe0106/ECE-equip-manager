from django.db import IntegrityError, transaction
from django.db.models import Count, Q
from django.shortcuts import get_object_or_404
from django.utils.decorators import method_decorator
from django.views.decorators.csrf import ensure_csrf_cookie
from rest_framework import generics, serializers, status
from rest_framework.exceptions import NotFound, ValidationError
from rest_framework.pagination import PageNumberPagination
from rest_framework.parsers import MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from equipmanager.excel import excel_response
from users.permissions import InventoryRolePermissions, StaffRolePermissions

from .analytics_reports import availability_report
from .imports import NO_FILE, ImportFileError, ImportTechnicianError, run_import
from .models import Asset, Category, Certification, EquipmentType
from .serializers import (
    AssetCreateSerializer,
    AssetSerializer,
    AvailabilityAnalyticsQuerySerializer,
    CategoryCreateSerializer,
    CategoryLifecycleSerializer,
    CategorySerializer,
    CategorySummarySerializer,
    CertificationCreateSerializer,
    CertificationSerializer,
    EquipmentTypeCertificationRequirementsSerializer,
    EquipmentTypeCreateSerializer,
    EquipmentTypeLookupSerializer,
    EquipmentTypeManagementSerializer,
    EquipmentTypeSerializer,
)
from .services import (
    AssetLifecycleRuleError,
    TaxonomyLifecycleRuleError,
    archive_asset,
    archive_category,
    archive_equipment_type,
    reactivate_asset,
    restore_asset,
    restore_category,
    restore_equipment_type,
    retire_asset,
)


class AssetPagination(PageNumberPagination):
    page_size = 20


class Dashboard(APIView):
    """Issue #46: current counts of eligible, non-retired assets."""

    permission_classes = (InventoryRolePermissions,)
    queryset = Asset.objects.all()

    def get(self, request):
        counts = Asset.objects.filter(
            is_deleted=False,
            type__is_deleted=False,
            type__category__is_deleted=False,
            status__in=(
                Asset.Status.AVAILABLE,
                Asset.Status.ON_LOAN,
                Asset.Status.UNDER_MAINTENANCE,
            ),
        ).exclude(status=Asset.Status.RETIRED).aggregate(
            total_assets=Count("pk"),
            available_assets=Count("pk", filter=Q(status=Asset.Status.AVAILABLE)),
            on_loan_assets=Count("pk", filter=Q(status=Asset.Status.ON_LOAN)),
            under_maintenance_assets=Count(
                "pk", filter=Q(status=Asset.Status.UNDER_MAINTENANCE)
            ),
        )
        return Response(counts)


class AvailabilityAnalytics(APIView):
    permission_classes = (IsAuthenticated,)

    def get(self, request):
        query = AvailabilityAnalyticsQuerySerializer(data=request.query_params)
        query.is_valid(raise_exception=True)
        params = query.validated_data
        rows = availability_report(
            category_id=params.get("category_id"),
            equipment_type_id=params.get("equipment_type_id"),
        )
        if params.get("export") == "xlsx":
            return excel_response(
                filename="equipment-availability.xlsx",
                sheet_title="Availability",
                headers=(
                    "Category",
                    "Equipment Type",
                    "Total Assets",
                    "Available",
                    "On Loan",
                    "Under Maintenance",
                    "Retired",
                ),
                rows=(
                    (
                        row["category_name"],
                        row["equipment_type_name"],
                        row["total_assets"],
                        row["available_assets"],
                        row["on_loan_assets"],
                        row["under_maintenance_assets"],
                        row["retired_assets"],
                    )
                    for row in rows
                ),
            )
        return Response({"results": rows})


DELETED_FILTER_VALUES = ("false", "true", "all")


def save_or_raise_duplicate(serializer, constraint, message):
    """Save, turning a race on the unique name constraint into a 400 like the serializer's own check."""
    try:
        with transaction.atomic():
            return serializer.save()
    except IntegrityError as exc:
        constraint_name = getattr(getattr(exc.__cause__, "diag", None), "constraint_name", None)
        if constraint_name != constraint:
            raise
        raise ValidationError({"name": message}) from exc

@method_decorator(ensure_csrf_cookie, name="dispatch")
class CategoryLookupList(generics.ListCreateAPIView):
    queryset = Category.objects.filter(is_deleted=False).order_by(
        "name", "category_id"
    )
    serializer_class = CategorySerializer
    permission_classes = (InventoryRolePermissions,)

    def get_serializer_class(self):
        if self.request.method == "POST":
            return CategoryCreateSerializer
        return CategorySerializer

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        category = save_or_raise_duplicate(
            serializer,
            "inventory_category_name_key_unique",
            "A category with this name already exists.",
        )
        return Response(CategorySerializer(category).data, status=status.HTTP_201_CREATED)


@method_decorator(ensure_csrf_cookie, name="dispatch")
class CertificationListCreate(generics.ListCreateAPIView):
    queryset = Certification.objects.all().order_by("name", "certification_id")
    serializer_class = CertificationSerializer
    permission_classes = (InventoryRolePermissions,)

    def get_serializer_class(self):
        if self.request.method == "POST":
            return CertificationCreateSerializer
        return CertificationSerializer

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        certification = save_or_raise_duplicate(
            serializer,
            "inventory_certification_name_ci_unique",
            "A certification with this name already exists.",
        )
        return Response(
            CertificationSerializer(certification).data,
            status=status.HTTP_201_CREATED,
        )


@method_decorator(ensure_csrf_cookie, name="dispatch")
class EquipmentTypeLookupList(generics.ListCreateAPIView):
    queryset = EquipmentType.objects.all()
    serializer_class = EquipmentTypeLookupSerializer
    permission_classes = (InventoryRolePermissions,)

    def get_serializer_class(self):
        if self.request.method == "POST":
            return EquipmentTypeCreateSerializer
        return EquipmentTypeLookupSerializer

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        category_id = serializer.validated_data["category"].pk
        with transaction.atomic():
            category = Category.objects.select_for_update(of=("self",)).get(
                pk=category_id
            )
            if category.is_deleted:
                raise ValidationError(
                    {"category_id": ["Restore the category before adding equipment types."]}
                )
            serializer.validated_data["category"] = category
            equipment_type = save_or_raise_duplicate(
                serializer,
                "inventory_equipment_type_category_name_key_unique",
                "An equipment type with this name already exists in this category.",
            )
        return Response(
            EquipmentTypeLookupSerializer(equipment_type).data,
            status=status.HTTP_201_CREATED,
        )

    def get_queryset(self):
        deleted = self.request.query_params.get("deleted", "false").lower()

        if deleted not in DELETED_FILTER_VALUES:
            raise ValidationError(
                {"deleted": ['Must be one of: "false", "true", "all".']}
            )

        equipment_types = EquipmentType.objects.filter(
            category__is_deleted=False,
        )

        if deleted != "all":
            equipment_types = equipment_types.filter(
                is_deleted=(deleted == "true")
            )

        category_id = self.request.query_params.get("category_id")
        if category_id:
            try:
                category_id = int(category_id)
            except ValueError as exc:
                raise ValidationError(
                    {"category_id": "Must be a valid integer."}
                ) from exc

            equipment_types = equipment_types.filter(category_id=category_id)

        return (
            equipment_types.select_related("category")
            .prefetch_related("certifications")
            .order_by("type_id")
        )


@method_decorator(ensure_csrf_cookie, name="dispatch")
class EquipmentTypeCertificationRequirements(APIView):
    queryset = EquipmentType.objects.all()
    permission_classes = (InventoryRolePermissions,)

    def get_queryset(self):
        return EquipmentType.objects.filter(
            is_deleted=False,
            category__is_deleted=False,
        ).select_related("category")

    def get(self, request, pk):
        equipment_type = get_object_or_404(self.get_queryset(), pk=pk)
        return Response(EquipmentTypeLookupSerializer(equipment_type).data)

    def put(self, request, pk):
        equipment_type = get_object_or_404(self.get_queryset(), pk=pk)
        serializer = EquipmentTypeCertificationRequirementsSerializer(
            data=request.data,
        )
        serializer.is_valid(raise_exception=True)
        equipment_type.certifications.set(serializer.validated_data["certification_ids"])
        equipment_type.refresh_from_db()
        return Response(EquipmentTypeLookupSerializer(equipment_type).data)


@method_decorator(ensure_csrf_cookie, name="dispatch")
class AssetListCreateAPIView(generics.ListCreateAPIView):
    queryset = Asset.objects.all()
    pagination_class = AssetPagination
    permission_classes = (InventoryRolePermissions,)

    def get_queryset(self):
        deleted = self.request.query_params.get("deleted", "false").lower()
        if deleted not in DELETED_FILTER_VALUES:
            raise ValidationError(
                {"deleted": ['Must be one of: "false", "true", "all".']}
            )

        assets = Asset.objects.select_related("type__category").prefetch_related(
            "type__certifications"
        )
        if deleted == "false":
            assets = assets.filter(
                is_deleted=False,
                type__is_deleted=False,
                type__category__is_deleted=False,
            )
        elif deleted == "true":
            assets = assets.filter(is_deleted=True)
        else:
            assets = assets.filter(
                Q(is_deleted=True)
                | Q(
                    is_deleted=False,
                    type__is_deleted=False,
                    type__category__is_deleted=False,
                )
            )
        assets = assets.order_by("asset_id")

        search = self.request.query_params.get("search", "").strip()
        if search:
            assets = assets.filter(
                Q(asset_identifier__icontains=search) | Q(name__icontains=search)
            )

        # The older Asset ID lookup keeps matching identifiers only.
        asset_identifier = self.request.query_params.get("asset_identifier", "").strip()
        if asset_identifier:
            assets = assets.filter(asset_identifier__icontains=asset_identifier)

        category_id = self.request.query_params.get("category_id", "").strip()
        if category_id:
            try:
                category_id = int(category_id)
            except ValueError as exc:
                raise ValidationError(
                    {"category_id": "Must be a valid category ID."}
                ) from exc
            assets = assets.filter(type__category_id=category_id)

        equipment_type_id = self.request.query_params.get(
            "equipment_type_id", ""
        ).strip()
        if equipment_type_id:
            try:
                equipment_type_id = int(equipment_type_id)
            except ValueError as exc:
                raise ValidationError(
                    {"equipment_type_id": "Must be a valid equipment type ID."}
                ) from exc
            assets = assets.filter(type_id=equipment_type_id)

        status_filter = self.request.query_params.get("status")
        if status_filter:
            if status_filter not in Asset.Status.values:
                raise ValidationError({"status": "Select a valid asset status."})
            assets = assets.filter(status=status_filter)
        return assets

    def get_serializer_class(self):
        if self.request.method == "POST":
            return AssetCreateSerializer
        return AssetSerializer

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            with transaction.atomic():
                asset = serializer.save()
        except IntegrityError as exc:
            constraint_name = getattr(
                getattr(exc.__cause__, "diag", None), "constraint_name", None
            )
            if constraint_name != "inventory_asset_identifier_ci_unique":
                raise
            raise ValidationError(
                {"asset_identifier": "An asset with this Asset ID already exists."}
            ) from exc

        response_serializer = AssetSerializer(
            asset,
            context=self.get_serializer_context(),
        )
        return Response(response_serializer.data, status=status.HTTP_201_CREATED)


class AssetDetail(generics.RetrieveUpdateAPIView):
    queryset = (
        Asset.objects.filter(
            Q(is_deleted=True)
            | Q(
                is_deleted=False,
                type__is_deleted=False,
                type__category__is_deleted=False,
            )
        )
        .select_related("type__category")
    )
    serializer_class = AssetSerializer
    permission_classes = (InventoryRolePermissions,)

    def update(self, request, *args, **kwargs):
        instance = self.get_object()
        if "status" in request.data:
            raise ValidationError(
                {"status": "Asset status must be changed through its dedicated workflow."}
            )
        requested_identifier = request.data.get("asset_identifier")
        if (
            requested_identifier is not None
            and requested_identifier != instance.asset_identifier
        ):
            raise ValidationError(
                {"asset_identifier": "Asset ID cannot be changed after creation."}
            )
        return super().update(request, *args, **kwargs)


class AssetLifecycleAction(APIView):
    """POST-only asset lifecycle action handled by an inventory service."""

    permission_classes = (InventoryRolePermissions,)
    queryset = Asset.objects.all()
    service = None

    def post(self, request, pk):
        try:
            asset = type(self).service(asset_id=pk)
        except AssetLifecycleRuleError as exc:
            raise ValidationError(
                {field: [message] for field, message in exc.detail.items()}
            ) from exc
        except Asset.DoesNotExist as exc:
            raise NotFound("The asset does not exist.") from exc
        return Response(AssetSerializer(asset).data)


class AssetRetire(AssetLifecycleAction):
    service = retire_asset


class AssetReactivate(AssetLifecycleAction):
    service = reactivate_asset


class AssetArchive(AssetLifecycleAction):
    service = archive_asset


class AssetRestore(AssetLifecycleAction):
    service = restore_asset


class TaxonomyLifecycleAction(APIView):
    permission_classes = (InventoryRolePermissions,)
    queryset = Category.objects.all()
    model = Category
    serializer_class = CategoryLifecycleSerializer
    service = None
    service_id_name = "category_id"

    def post(self, request, pk):
        try:
            record = type(self).service(**{self.service_id_name: pk})
        except TaxonomyLifecycleRuleError as exc:
            raise ValidationError(
                {field: [message] for field, message in exc.detail.items()}
            ) from exc
        except self.model.DoesNotExist as exc:
            raise NotFound("The record does not exist.") from exc
        return Response(self.serializer_class(record).data)


class CategoryArchive(TaxonomyLifecycleAction):
    service = archive_category


class CategoryRestore(TaxonomyLifecycleAction):
    service = restore_category


class EquipmentTypeLifecycleAction(TaxonomyLifecycleAction):
    queryset = EquipmentType.objects.all()
    model = EquipmentType
    serializer_class = EquipmentTypeSerializer
    service_id_name = "type_id"


class EquipmentTypeArchive(EquipmentTypeLifecycleAction):
    service = archive_equipment_type


class EquipmentTypeRestore(EquipmentTypeLifecycleAction):
    service = restore_equipment_type



class CategoryList(generics.ListAPIView):
    """List categories for the Categories screen, sorted by ID (lowest first).

    Query parameters:
    - deleted: "false" (default) lists active categories, "true" lists soft-deleted
      categories, "all" lists both.
    - search: case-insensitive match on part of the name.
    """

    serializer_class = CategorySummarySerializer
    permission_classes = (InventoryRolePermissions,)
    queryset = Category.objects.all()

    def get_queryset(self):
        queryset = Category.objects.annotate(
            equipment_type_count=Count(
                "equipment_types",
                filter=Q(equipment_types__is_deleted=False),
            ),
        )

        deleted = self.request.query_params.get("deleted", "false").lower()
        if deleted not in DELETED_FILTER_VALUES:
            raise ValidationError(
                {"deleted": ['Must be one of: "false", "true", "all".']}
            )
        if deleted != "all":
            queryset = queryset.filter(is_deleted=(deleted == "true"))

        search = self.request.query_params.get("search", "").strip()
        if search:
            queryset = queryset.filter(name__icontains=search)

        return queryset.order_by("category_id")


class CategoryEquipmentTypeList(generics.ListAPIView):
    """List a category's types with active asset counts and an optional archive filter."""

    serializer_class = EquipmentTypeManagementSerializer
    permission_classes = (InventoryRolePermissions,)
    queryset = EquipmentType.objects.all()

    def get_queryset(self):
        category = generics.get_object_or_404(
            Category, category_id=self.kwargs["pk"]
        )
        deleted = self.request.query_params.get("deleted", "false").lower()
        if deleted not in DELETED_FILTER_VALUES:
            raise ValidationError(
                {"deleted": ['Must be one of: "false", "true", "all".']}
            )

        equipment_types = category.equipment_types.annotate(
            active_asset_count=Count(
                "assets",
                filter=Q(assets__is_deleted=False),
            )
        )
        if deleted != "all":
            equipment_types = equipment_types.filter(is_deleted=(deleted == "true"))

        search = self.request.query_params.get("search", "").strip()
        if search:
            equipment_types = equipment_types.filter(
                Q(name__icontains=search) | Q(description__icontains=search)
            )

        return (
            equipment_types
            .select_related("category")
            .order_by("type_id")
        )


class AssetImportOptionsSerializer(serializers.Serializer):
    repair_technician_id = serializers.IntegerField(required=False, allow_null=True)


class AssetImportBase(APIView):
    """Spreadsheet import: Validate previews the import, Import runs it."""

    permission_classes = (StaffRolePermissions,)
    parser_classes = (MultiPartParser,)
    commit = False
    success_status = status.HTTP_200_OK

    def post(self, request):
        upload = request.FILES.get("file")
        if upload is None:
            raise ValidationError({"file": [NO_FILE]})
        options = AssetImportOptionsSerializer(data=request.data)
        options.is_valid(raise_exception=True)
        try:
            summary = run_import(
                upload=upload,
                repair_technician_id=options.validated_data.get("repair_technician_id"),
                commit=self.commit,
            )
        except ImportFileError as exc:
            raise ValidationError({"file": [exc.message]}) from exc
        except ImportTechnicianError as exc:
            raise ValidationError({"repair_technician_id": [exc.message]}) from exc
        return Response(summary, status=self.success_status)


class AssetImportValidate(AssetImportBase):
    pass


class AssetImport(AssetImportBase):
    commit = True
    success_status = status.HTTP_201_CREATED
