from django.urls import path

from . import views
from .analytics import EquipmentAvailability
from .exports import InventoryExport

urlpatterns = [
    path('analytics/availability-summary/', EquipmentAvailability.as_view(), name='analytics-availability-summary'),
    path("dashboard/", views.Dashboard.as_view(), name="dashboard"),
    path(
        "analytics/availability/",
        views.AvailabilityAnalytics.as_view(),
        name="analytics-availability",
    ),
    # Lookup for the Add Asset form: id and name only, ordered by name.
    path("categories/", views.CategoryLookupList.as_view(), name="category-list"),
    # Categories page: ordered by ID, with status and equipment type count.
    path(
        "categories/summary/",
        views.CategoryList.as_view(),
        name="category-summary-list",
    ),
    path(
        "categories/<int:pk>/equipment-types/",
        views.CategoryEquipmentTypeList.as_view(),
        name="category-equipment-type-list",
    ),
    path(
        "categories/<int:pk>/archive/",
        views.CategoryArchive.as_view(),
        name="category-archive",
    ),
    path(
        "categories/<int:pk>/restore/",
        views.CategoryRestore.as_view(),
        name="category-restore",
    ),
    path(
        "certifications/",
        views.CertificationListCreate.as_view(),
        name="certification-list",
    ),
    path(
        "equipment-types/",
        views.EquipmentTypeLookupList.as_view(),
        name="equipment-type-list",
    ),
    path(
        "equipment-types/<int:pk>/certifications/",
        views.EquipmentTypeCertificationRequirements.as_view(),
        name="equipment-type-certifications",
    ),
    path(
        "equipment-types/<int:pk>/archive/",
        views.EquipmentTypeArchive.as_view(),
        name="equipment-type-archive",
    ),
    path(
        "equipment-types/<int:pk>/restore/",
        views.EquipmentTypeRestore.as_view(),
        name="equipment-type-restore",
    ),
    path("assets/", views.AssetListCreateAPIView.as_view(), name="asset-list"),
    path("assets/export/", InventoryExport.as_view(), name="asset-export"),
    path("assets/import/", views.AssetImport.as_view(), name="asset-import"),
    path(
        "assets/import/validate/",
        views.AssetImportValidate.as_view(),
        name="asset-import-validate",
    ),
    path(
        "assets/<int:pk>/",
        views.AssetDetail.as_view(),
        name="asset-detail",
    ),
    path("assets/<int:pk>/retire/", views.AssetRetire.as_view(), name="asset-retire"),
    path(
        "assets/<int:pk>/reactivate/",
        views.AssetReactivate.as_view(),
        name="asset-reactivate",
    ),
    path("assets/<int:pk>/archive/", views.AssetArchive.as_view(), name="asset-archive"),
    path("assets/<int:pk>/restore/", views.AssetRestore.as_view(), name="asset-restore"),
    path("assets/lookup/", views.AssetListCreateAPIView.as_view(), name="asset-lookup"),
]
