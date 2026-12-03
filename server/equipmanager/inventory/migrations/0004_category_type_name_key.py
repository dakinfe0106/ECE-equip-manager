from collections import defaultdict

from django.db import migrations, models


def frozen_name_key(value):
    # Copy of equipmanager.text.name_key as of this migration; do not import it.
    key = "".join(character for character in value.casefold() if character.isalnum())
    if len(key) > 1 and key.endswith("s"):
        key = key[:-1]
    return key


def backfill_name_keys(apps, schema_editor):
    Category = apps.get_model("inventory", "Category")
    EquipmentType = apps.get_model("inventory", "EquipmentType")

    categories = list(Category.objects.order_by("category_id"))
    types = list(EquipmentType.objects.order_by("type_id"))
    groups = defaultdict(list)
    for category in categories:
        category.name_key = frozen_name_key(category.name)
        groups[("category", category.name_key)].append(category.name)
    for equipment_type in types:
        equipment_type.name_key = frozen_name_key(equipment_type.name)
        groups[("type", equipment_type.category_id, equipment_type.name_key)].append(
            equipment_type.name
        )

    collisions = [names for names in groups.values() if len(names) > 1]
    empty = [
        record.name for record in (*categories, *types) if not record.name_key
    ]
    if collisions or empty:
        problems = [" / ".join(names) for names in collisions]
        problems += [f"{name} (no letters or numbers)" for name in empty]
        raise RuntimeError("Rename these before migrating: " + "; ".join(problems))

    Category.objects.bulk_update(categories, ["name_key"])
    EquipmentType.objects.bulk_update(types, ["name_key"])


class Migration(migrations.Migration):
    """Category and equipment type names are unique by a normalized name key."""

    dependencies = [
        ("inventory", "0003_asset_identifier_case_insensitive"),
    ]

    operations = [
        migrations.AddField(
            model_name="category",
            name="name_key",
            field=models.CharField(default="", editable=False, max_length=255),
        ),
        migrations.AddField(
            model_name="equipmenttype",
            name="name_key",
            field=models.CharField(default="", editable=False, max_length=255),
        ),
        migrations.RunPython(backfill_name_keys, migrations.RunPython.noop),
        migrations.RemoveConstraint(
            model_name="category",
            name="inventory_category_name_ci_unique",
        ),
        migrations.RemoveConstraint(
            model_name="equipmenttype",
            name="inventory_equipment_type_category_name_ci_unique",
        ),
        migrations.AddConstraint(
            model_name="category",
            constraint=models.UniqueConstraint(
                fields=("name_key",), name="inventory_category_name_key_unique"
            ),
        ),
        migrations.AddConstraint(
            model_name="category",
            constraint=models.CheckConstraint(
                condition=~models.Q(name_key=""),
                name="inventory_category_name_key_nonempty",
            ),
        ),
        migrations.AddConstraint(
            model_name="equipmenttype",
            constraint=models.UniqueConstraint(
                fields=("category", "name_key"),
                name="inventory_equipment_type_category_name_key_unique",
            ),
        ),
        migrations.AddConstraint(
            model_name="equipmenttype",
            constraint=models.CheckConstraint(
                condition=~models.Q(name_key=""),
                name="inventory_equipment_type_name_key_nonempty",
            ),
        ),
    ]
