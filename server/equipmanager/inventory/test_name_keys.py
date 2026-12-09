from concurrent.futures import ThreadPoolExecutor
from threading import Barrier

import pytest
from django.contrib import admin
from django.contrib.auth import get_user_model
from django.db import IntegrityError, close_old_connections, connection, transaction
from django.db.migrations.executor import MigrationExecutor
from django.test import RequestFactory
from rest_framework.test import APIClient

from equipmanager.text import name_key

from .admin import CategoryAdmin, EquipmentTypeAdmin
from .models import (
    Category,
    EquipmentType,
    category_exists_message,
    type_exists_message,
)

BEFORE_KEYS = [("inventory", "0003_asset_identifier_case_insensitive")]
WITH_KEYS = [("inventory", "0004_category_type_name_key")]


@pytest.mark.parametrize(
    ("value", "expected"),
    (
        ("Multi-meter", "multimeter"),
        ("Multimeters", "multimeter"),
        ("  Lab   Kits ", "labkit"),
        ("lab kit", "labkit"),
        ("Raspberry Pi 5 (8 GB)", "raspberrypi58gb"),
        ("Café", "café"),
        ("S", "s"),
        ("---", ""),
        ("Bench Tools", "benchtool"),
    ),
)
def test_name_key(value, expected):
    assert name_key(value) == expected


@pytest.mark.django_db
def test_save_sets_name_key_and_keeps_spelling():
    category = Category.objects.create(name=" Multi-meters ")

    category.refresh_from_db()
    assert category.name == "Multi-meters"
    assert category.name_key == "multimeter"


@pytest.mark.django_db
def test_database_rejects_category_key_duplicate():
    Category.objects.create(name="Lab Kits")

    with pytest.raises(IntegrityError), transaction.atomic():
        Category.objects.create(name="lab-kit")


@pytest.mark.django_db
def test_database_rejects_type_key_duplicate_in_same_category_only():
    tools = Category.objects.create(name="Bench Tools")
    test_gear = Category.objects.create(name="Test Bench Equipment")
    EquipmentType.objects.create(category=tools, name="Multimeter")

    with pytest.raises(IntegrityError), transaction.atomic():
        EquipmentType.objects.create(category=tools, name="Multi-meters")

    other = EquipmentType.objects.create(category=test_gear, name="Multi-meters")
    assert other.name_key == "multimeter"


@pytest.mark.django_db
def test_archived_names_stay_reserved():
    Category.objects.create(name="Monitors", is_deleted=True)

    with pytest.raises(IntegrityError), transaction.atomic():
        Category.objects.create(name="Monitor")



@pytest.mark.django_db
def test_save_with_update_fields_name_refreshes_key():
    category = Category.objects.create(name="Lab Kits")
    category.name = "Monitors"
    category.save(update_fields=["name"])
    equipment_type = EquipmentType.objects.create(category=category, name="Multimeter")
    equipment_type.name = "Oscilloscopes"
    equipment_type.save(update_fields=("name",))

    category.refresh_from_db()
    equipment_type.refresh_from_db()
    assert category.name_key == "monitor"
    assert equipment_type.name_key == "oscilloscope"

def migrate(target):
    executor = MigrationExecutor(connection)
    executor.migrate(target)
    return executor.loader.project_state(target).apps


def migrate_to_latest():
    executor = MigrationExecutor(connection)
    executor.migrate(executor.loader.graph.leaf_nodes())


@pytest.mark.django_db(transaction=True)
def test_migration_backfills_keys():
    try:
        old_apps = migrate(BEFORE_KEYS)
        old_category = old_apps.get_model("inventory", "Category")
        old_type = old_apps.get_model("inventory", "EquipmentType")
        kits = old_category.objects.create(name="Lab Kits")
        old_type.objects.create(category=kits, name="Multi-meter")

        new_apps = migrate(WITH_KEYS)

        new_category = new_apps.get_model("inventory", "Category")
        new_type = new_apps.get_model("inventory", "EquipmentType")
        assert new_category.objects.get(name="Lab Kits").name_key == "labkit"
        assert new_type.objects.get(name="Multi-meter").name_key == "multimeter"
    finally:
        migrate_to_latest()


@pytest.mark.django_db(transaction=True)
def test_migration_refuses_colliding_rows():
    old_apps = migrate(BEFORE_KEYS)
    old_category = old_apps.get_model("inventory", "Category")
    old_category.objects.create(name="Lab Kit")
    old_category.objects.create(name="Lab Kits")
    try:
        with pytest.raises(Exception) as excinfo:
            migrate(WITH_KEYS)

        assert "Lab Kit / Lab Kits" in str(excinfo.value)
        applied = MigrationExecutor(connection).loader.applied_migrations
        assert ("inventory", "0003_asset_identifier_case_insensitive") in applied
        assert ("inventory", "0004_category_type_name_key") not in applied
    finally:
        old_category.objects.filter(name__in=("Lab Kit", "Lab Kits")).delete()
        migrate_to_latest()


# Model validation (admin and imports)


@pytest.mark.django_db
def test_find_conflict_matches_variants_and_archived():
    monitors = Category.objects.create(name="Monitors", is_deleted=True)

    assert Category.find_conflict("monitor") == monitors
    assert Category.find_conflict(" MONITOR-S ") == monitors
    assert Category.find_conflict("monitor", exclude_pk=monitors.pk) is None
    assert Category.find_conflict("Monitor arm") is None


@pytest.mark.django_db
def test_find_type_conflict_is_scoped_to_category():
    tools = Category.objects.create(name="Bench Tools")
    other = Category.objects.create(name="Test Bench Equipment")
    multimeter = EquipmentType.objects.create(category=tools, name="Multimeter")

    assert EquipmentType.find_conflict(tools.pk, "multi meters") == multimeter
    assert EquipmentType.find_conflict(other.pk, "multi meters") is None


def test_exists_messages():
    assert (
        category_exists_message(Category(name="Lab Kits"))
        == 'A category named "Lab Kits" already exists.'
    )
    assert (
        type_exists_message(EquipmentType(name="Multimeter", is_deleted=True))
        == 'An equipment type named "Multimeter" already exists in this category (archived).'
    )


def admin_form(model_admin, data, instance=None):
    request = RequestFactory().post("/")
    request.user = get_user_model().objects.create_superuser(
        username=f"admin-{get_user_model().objects.count()}",
        password="test-password",
        role="ADMINISTRATOR",
    )
    form_class = model_admin.get_form(request, obj=instance)
    return form_class(data=data, instance=instance)


@pytest.mark.django_db
def test_admin_add_form_reports_variant():
    Category.objects.create(name="Lab Kits")

    form = admin_form(CategoryAdmin(Category, admin.site), {"name": "lab-kit"})

    assert not form.is_valid()
    assert form.errors["name"] == ['A category named "Lab Kits" already exists.']


@pytest.mark.django_db
def test_admin_rename_to_own_variant_is_allowed():
    lab_kit = Category.objects.create(name="Lab Kit")

    form = admin_form(
        CategoryAdmin(Category, admin.site), {"name": "Lab Kits"}, instance=lab_kit
    )

    assert form.is_valid(), form.errors
    form.save()
    lab_kit.refresh_from_db()
    assert lab_kit.name == "Lab Kits"


@pytest.mark.django_db
def test_admin_rejects_punctuation_only_name():
    form = admin_form(CategoryAdmin(Category, admin.site), {"name": "---"})

    assert not form.is_valid()
    assert form.errors["name"] == ["Name must contain a letter or number."]


@pytest.mark.django_db
def test_admin_type_form_reports_variant_in_same_category():
    tools = Category.objects.create(name="Bench Tools")
    EquipmentType.objects.create(category=tools, name="Multimeter")

    form = admin_form(
        EquipmentTypeAdmin(EquipmentType, admin.site),
        {"name": "multi meter", "category": tools.pk, "description": ""},
    )

    assert not form.is_valid()
    assert form.errors["name"] == [
        'An equipment type named "Multimeter" already exists in this category.'
    ]


# API


@pytest.fixture
def technician_client(db):
    user = get_user_model().objects.create_user(
        username="names-tech", password="test-password", role="TECHNICIAN"
    )
    client = APIClient()
    client.force_authenticate(user=user)
    return client


@pytest.mark.parametrize("variant", ("lab kit", "LAB-KITS", "Lab  Kits", "Lab Kit."))
def test_category_api_rejects_variants(technician_client, variant):
    Category.objects.create(name="Lab Kits")

    response = technician_client.post("/api/categories/", {"name": variant}, format="json")

    assert response.status_code == 400
    assert response.json() == {"name": ['A category named "Lab Kits" already exists.']}
    assert Category.objects.count() == 1


def test_category_api_rejects_archived_variant(technician_client):
    Category.objects.create(name="Monitors", is_deleted=True)

    response = technician_client.post("/api/categories/", {"name": "monitor"}, format="json")

    assert response.status_code == 400
    assert response.json() == {
        "name": ['A category named "Monitors" already exists (archived).']
    }


def test_category_api_rejects_punctuation_only(technician_client):
    response = technician_client.post("/api/categories/", {"name": "---"}, format="json")

    assert response.status_code == 400
    assert response.json() == {"name": ["Name must contain a letter or number."]}


def test_category_api_keeps_spelling(technician_client):
    response = technician_client.post(
        "/api/categories/", {"name": " Multi-meters "}, format="json"
    )

    assert response.status_code == 201
    assert response.json()["name"] == "Multi-meters"


def test_type_api_rejects_variant_in_same_category(technician_client):
    tools = Category.objects.create(name="Test Bench Equipment")
    EquipmentType.objects.create(category=tools, name="Multimeter")

    response = technician_client.post(
        "/api/equipment-types/",
        {"name": "Multi-meter", "category_id": tools.pk},
        format="json",
    )

    assert response.status_code == 400
    assert response.json() == {
        "name": ['An equipment type named "Multimeter" already exists in this category.']
    }


def test_type_api_rejects_punctuation_only(technician_client):
    tools = Category.objects.create(name="Test Bench Equipment")

    response = technician_client.post(
        "/api/equipment-types/", {"name": "...", "category_id": tools.pk}, format="json"
    )

    assert response.status_code == 400
    assert response.json() == {"name": ["Name must contain a letter or number."]}


def test_type_api_allows_same_name_in_other_category(technician_client):
    tools = Category.objects.create(name="Test Bench Equipment")
    other = Category.objects.create(name="Bench Tools")
    EquipmentType.objects.create(category=tools, name="Multimeter")

    response = technician_client.post(
        "/api/equipment-types/",
        {"name": "Multi-meter", "category_id": other.pk},
        format="json",
    )

    assert response.status_code == 201


@pytest.mark.django_db(transaction=True)
def test_concurrent_type_variants_one_succeeds():
    tools = Category.objects.create(name="Test Bench Equipment")
    technician = get_user_model().objects.create_user(
        username="race-tech", password="test-password", role="TECHNICIAN"
    )
    barrier = Barrier(2)

    def create(name):
        close_old_connections()
        try:
            client = APIClient()
            client.force_authenticate(user=technician)
            barrier.wait(timeout=10)
            return client.post(
                "/api/equipment-types/",
                {"name": name, "category_id": tools.pk},
                format="json",
            ).status_code
        finally:
            close_old_connections()

    with ThreadPoolExecutor(max_workers=2) as executor:
        codes = list(executor.map(create, ("Multimeter", "Multi-meter")))

    assert sorted(codes) == [201, 400]
    assert EquipmentType.objects.filter(category=tools).count() == 1
