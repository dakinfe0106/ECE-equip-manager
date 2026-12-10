import pytest
from django.contrib import admin
from django.contrib.auth import get_user_model
from django.core.exceptions import ValidationError
from rest_framework.test import APIClient

from .admin import CategoryAdmin, EquipmentTypeAdmin
from .models import Asset, Category, Certification, EquipmentType
from .serializers import CategoryCreateSerializer, EquipmentTypeCreateSerializer
from .services import (
    TaxonomyLifecycleRuleError,
    archive_category,
    archive_equipment_type,
    restore_category,
    restore_equipment_type,
)


@pytest.fixture
def taxonomy(db):
    category = Category.objects.create(name="Lab Gear")
    equipment_type = EquipmentType.objects.create(
        category=category,
        name="Oscilloscopes",
    )
    return category, equipment_type


@pytest.fixture
def active_asset(taxonomy):
    _, equipment_type = taxonomy
    return Asset.objects.create(
        type=equipment_type,
        asset_identifier="TAX-001",
        name="Bench scope",
    )


def client_for(role="TECHNICIAN"):
    user = get_user_model().objects.create_user(
        username=f"taxonomy-{role.lower()}",
        password="test-password",
        role=role,
    )
    client = APIClient()
    client.force_authenticate(user=user)
    return client


def test_category_archive_requires_all_equipment_types_to_be_archived(taxonomy):
    category, equipment_type = taxonomy

    with pytest.raises(TaxonomyLifecycleRuleError) as excinfo:
        archive_category(category_id=category.pk)

    assert excinfo.value.detail == {
        "detail": (
            "Archive blocked: this category has 1 active equipment type. "
            "Archive each type first."
        )
    }
    category.refresh_from_db()
    assert category.is_deleted is False
    assert equipment_type.is_deleted is False


def test_category_archive_and_restore_do_not_cascade(taxonomy):
    category, equipment_type = taxonomy
    equipment_type.is_deleted = True
    equipment_type.save(update_fields=("is_deleted",))

    archived = archive_category(category_id=category.pk)
    assert archived.is_deleted is True
    assert EquipmentType.objects.get(pk=equipment_type.pk).is_deleted is True

    restored = restore_category(category_id=category.pk)
    assert restored.pk == category.pk
    assert restored.is_deleted is False
    assert EquipmentType.objects.get(pk=equipment_type.pk).is_deleted is True


@pytest.mark.parametrize("status", (Asset.Status.AVAILABLE, Asset.Status.RETIRED))
def test_type_archive_blocks_any_non_archived_asset_including_retired(
    taxonomy, active_asset, status
):
    _, equipment_type = taxonomy
    active_asset.status = status
    active_asset.save(update_fields=("status",))

    with pytest.raises(TaxonomyLifecycleRuleError) as excinfo:
        archive_equipment_type(type_id=equipment_type.pk)

    assert excinfo.value.detail == {
        "detail": (
            "Archive blocked: this equipment type has 1 active asset, including "
            "retired assets. Archive each asset first."
        )
    }
    equipment_type.refresh_from_db()
    assert equipment_type.is_deleted is False


def test_type_archive_and_restore_preserve_relationship_and_certifications(
    taxonomy, active_asset
):
    category, equipment_type = taxonomy
    certification = Certification.objects.create(name="Electrical Safety")
    equipment_type.certifications.add(certification)
    active_asset.is_deleted = True
    active_asset.save(update_fields=("is_deleted",))
    type_id = equipment_type.pk
    category_id = category.pk

    archived = archive_equipment_type(type_id=type_id)
    assert archived.is_deleted is True
    assert archived.category_id == category_id
    assert archived.certifications.filter(pk=certification.pk).exists()
    assert Asset.objects.get(pk=active_asset.pk).type_id == type_id

    restored = restore_equipment_type(type_id=type_id)
    assert restored.pk == type_id
    assert restored.is_deleted is False
    assert restored.category_id == category_id
    assert restored.certifications.filter(pk=certification.pk).exists()


def test_type_restore_requires_an_active_category(taxonomy):
    category, equipment_type = taxonomy
    equipment_type.is_deleted = True
    equipment_type.save(update_fields=("is_deleted",))
    category.is_deleted = True
    category.save(update_fields=("is_deleted",))

    with pytest.raises(TaxonomyLifecycleRuleError) as excinfo:
        restore_equipment_type(type_id=equipment_type.pk)

    assert excinfo.value.detail == {
        "detail": "Restore the category before restoring this equipment type."
    }
    equipment_type.refresh_from_db()
    assert equipment_type.is_deleted is True


def test_taxonomy_lifecycle_api_permissions_responses_and_filters(taxonomy):
    category, equipment_type = taxonomy
    technician = client_for()
    faculty = client_for("FACULTY")

    archived_type = technician.post(f"/api/equipment-types/{equipment_type.pk}/archive/")
    assert archived_type.status_code == 200
    assert archived_type.json()["is_deleted"] is True
    assert archived_type.json()["type_id"] == equipment_type.pk
    assert technician.post(f"/api/categories/{category.pk}/archive/").status_code == 200

    archived_categories = technician.get(
        "/api/categories/summary/", {"deleted": "all"}
    ).json()
    assert next(row for row in archived_categories if row["category_id"] == category.pk)[
        "is_deleted"
    ] is True
    archived_types = technician.get(
        f"/api/categories/{category.pk}/equipment-types/",
        {"deleted": "all"},
    ).json()
    assert archived_types == [
        {
            "type_id": equipment_type.pk,
            "name": "Oscilloscopes",
            "description": "",
            "category": {"category_id": category.pk, "name": "Lab Gear"},
            "is_deleted": True,
            "required_certifications": [],
            "active_asset_count": 0,
        }
    ]

    assert faculty.post(f"/api/categories/{category.pk}/restore/").status_code == 403
    assert APIClient().post(f"/api/categories/{category.pk}/restore/").status_code == 403
    assert technician.post(f"/api/categories/{category.pk}/restore/").status_code == 200
    assert technician.post(f"/api/equipment-types/{equipment_type.pk}/restore/").status_code == 200


def test_lifecycle_flags_cannot_be_set_through_creation_serializers_or_api(taxonomy):
    category, equipment_type = taxonomy

    category_serializer = CategoryCreateSerializer(
        data={"name": "Archived Category", "is_deleted": True}
    )
    type_serializer = EquipmentTypeCreateSerializer(
        data={
            "name": "Archived Type",
            "category_id": category.pk,
            "is_deleted": True,
        }
    )
    assert category_serializer.is_valid() is False
    assert "is_deleted" in category_serializer.errors
    assert type_serializer.is_valid() is False
    assert "is_deleted" in type_serializer.errors

    client = client_for()
    category_response = client.post(
        "/api/categories/",
        {"name": "Archived Category", "is_deleted": True},
        format="json",
    )
    type_response = client.post(
        "/api/equipment-types/",
        {
            "name": "Archived Type",
            "category_id": category.pk,
            "is_deleted": True,
        },
        format="json",
    )
    assert category_response.status_code == 400
    assert type_response.status_code == 400
    category.refresh_from_db()
    equipment_type.refresh_from_db()
    assert category.is_deleted is False
    assert equipment_type.is_deleted is False


def test_taxonomy_admin_cannot_toggle_or_physically_delete_records(rf, taxonomy):
    request = rf.get("/admin/")
    category_admin = CategoryAdmin(Category, admin.site)
    type_admin = EquipmentTypeAdmin(EquipmentType, admin.site)

    assert "is_deleted" in category_admin.get_readonly_fields(request)
    assert "is_deleted" in type_admin.get_readonly_fields(request)
    assert "category" not in type_admin.get_readonly_fields(request, taxonomy[1])
    assert category_admin.has_delete_permission(request) is False
    assert type_admin.has_delete_permission(request) is False

    category, equipment_type = taxonomy
    category.is_deleted = True
    category.save(update_fields=("is_deleted",))
    equipment_type.category = category
    with pytest.raises(ValidationError, match="Restore the category"):
        type_admin.save_model(request, equipment_type, None, change=True)

    category_field = EquipmentType._meta.get_field("category")
    category_form_field = type_admin.formfield_for_foreignkey(category_field, request)
    assert list(category_form_field.queryset) == []
