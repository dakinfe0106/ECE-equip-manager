from django.core.exceptions import ValidationError
from django.db import connection, models
from django.db.models import CheckConstraint, Q, UniqueConstraint
from django.db.models.functions import Lower, Trim

from equipmanager.text import name_key, normalize_text

NAME_NEEDS_ALNUM = "Name must contain a letter or number."


def _archived_suffix(record) -> str:
    return " (archived)" if record.is_deleted else ""


def category_exists_message(existing: "Category") -> str:
    return f'A category named "{existing.name}" already exists{_archived_suffix(existing)}.'


def _with_name_key(update_fields):
    """Make a `save(update_fields=...)` that writes `name` also write `name_key`."""
    if update_fields is None or "name" not in update_fields:
        return update_fields
    return {*update_fields, "name_key"}


def type_exists_message(existing: "EquipmentType") -> str:
    return (
        f'An equipment type named "{existing.name}" already exists '
        f"in this category{_archived_suffix(existing)}."
    )

class Category(models.Model):
    category_id = models.AutoField(primary_key=True)
    name = models.CharField(max_length=255)
    name_key = models.CharField(max_length=255, default="", editable=False)
    is_deleted = models.BooleanField(default=False)

    class Meta:
        constraints = (
            UniqueConstraint(
                fields=("name_key",),
                name="inventory_category_name_key_unique",
            ),
            CheckConstraint(
                condition=~Q(name_key=""),
                name="inventory_category_name_key_nonempty",
            ),
            CheckConstraint(
                condition=Q(name=Trim("name")) & ~Q(name=""),
                name="inventory_category_name_trimmed_nonempty",
            ),
        )

    @classmethod
    def find_conflict(cls, name: str, *, exclude_pk: int | None = None):
        """Return the category (archived included) whose name matches `name`'s key."""
        return (
            cls.objects.filter(name_key=name_key(normalize_text(name)))
            .exclude(pk=exclude_pk)
            .first()
        )

    def clean(self):
        super().clean()
        self.name = normalize_text(self.name)
        if not name_key(self.name):
            raise ValidationError({"name": NAME_NEEDS_ALNUM})
        existing = Category.find_conflict(self.name, exclude_pk=self.pk)
        if existing is not None:
            raise ValidationError({"name": category_exists_message(existing)})

    def save(self, *args, **kwargs):
        self.name = normalize_text(self.name)
        self.name_key = name_key(self.name)
        kwargs["update_fields"] = _with_name_key(kwargs.get("update_fields"))
        super().save(*args, **kwargs)

    def __str__(self):
        return self.name


class Certification(models.Model):
    certification_id = models.AutoField(primary_key=True)
    name = models.CharField(max_length=255)

    class Meta:
        ordering = ("name", "certification_id")
        constraints = (
            UniqueConstraint(
                Lower("name"),
                name="inventory_certification_name_ci_unique",
            ),
            CheckConstraint(
                condition=Q(name=Trim("name")) & ~Q(name=""),
                name="inventory_certification_name_trimmed_nonempty",
            ),
        )

    def save(self, *args, **kwargs):
        self.name = normalize_text(self.name)
        super().save(*args, **kwargs)

    def __str__(self):
        return self.name


class EquipmentType(models.Model):
    type_id = models.AutoField(primary_key=True)
    category = models.ForeignKey(
        Category,
        db_column="category_id",
        on_delete=models.PROTECT,
        related_name="equipment_types",
    )
    name = models.CharField(max_length=255)
    name_key = models.CharField(max_length=255, default="", editable=False)
    description = models.TextField(default="")
    is_deleted = models.BooleanField(default=False)
    certifications = models.ManyToManyField(
        Certification,
        through="TypeCertification",
        related_name="equipment_types",
    )

    class Meta:
        constraints = (
            UniqueConstraint(
                fields=("category", "name_key"),
                name="inventory_equipment_type_category_name_key_unique",
            ),
            CheckConstraint(
                condition=~Q(name_key=""),
                name="inventory_equipment_type_name_key_nonempty",
            ),
            CheckConstraint(
                condition=Q(name=Trim("name")) & ~Q(name=""),
                name="inventory_equipment_type_name_trimmed_nonempty",
            ),
        )

    @classmethod
    def find_conflict(
        cls, category_id: int, name: str, *, exclude_pk: int | None = None
    ):
        """Return the type in `category_id` (archived included) matching `name`'s key."""
        return (
            cls.objects.filter(
                category_id=category_id, name_key=name_key(normalize_text(name))
            )
            .exclude(pk=exclude_pk)
            .first()
        )

    def clean(self):
        super().clean()
        self.name = normalize_text(self.name)
        if not name_key(self.name):
            raise ValidationError({"name": NAME_NEEDS_ALNUM})
        if self.category_id is None:
            return
        existing = EquipmentType.find_conflict(
            self.category_id, self.name, exclude_pk=self.pk
        )
        if existing is not None:
            raise ValidationError({"name": type_exists_message(existing)})

    def save(self, *args, **kwargs):
        self.name = normalize_text(self.name)
        self.name_key = name_key(self.name)
        self.description = normalize_text(self.description)
        kwargs["update_fields"] = _with_name_key(kwargs.get("update_fields"))
        super().save(*args, **kwargs)

    def __str__(self):
        return self.name


class TypeCertification(models.Model):
    pk = models.CompositePrimaryKey("type", "certification")
    type = models.ForeignKey(
        EquipmentType,
        db_column="type_id",
        on_delete=models.PROTECT,
        related_name="type_certifications",
    )
    certification = models.ForeignKey(
        Certification,
        db_column="certification_id",
        on_delete=models.PROTECT,
        related_name="type_certifications",
    )


ASSET_IDENTIFIER_SEQUENCE = "inventory_asset_identifier_seq"
ASSET_IDENTIFIER_PREFIX = "EMS-"


def format_asset_identifier(number):
    return f"{ASSET_IDENTIFIER_PREFIX}{number:06d}"


def reserve_asset_identifiers(count):
    """Return `count` new Asset IDs such as EMS-000123, in ascending order.

    Numbers come from a PostgreSQL sequence, so concurrent requests never get
    the same value. Numbers whose ID is already used (ignoring case) are skipped.
    """
    identifiers = []
    with connection.cursor() as cursor:
        while len(identifiers) < count:
            cursor.execute(
                "SELECT nextval(%s) FROM generate_series(1, %s)",
                [ASSET_IDENTIFIER_SEQUENCE, count - len(identifiers)],
            )
            candidates = [
                format_asset_identifier(number)
                for number in sorted(row[0] for row in cursor.fetchall())
            ]
            taken = set(
                Asset.objects.annotate(identifier_lower=Lower("asset_identifier"))
                .filter(identifier_lower__in=[value.lower() for value in candidates])
                .values_list("identifier_lower", flat=True)
            )
            identifiers.extend(
                value for value in candidates if value.lower() not in taken
            )
    return identifiers


class Asset(models.Model):
    class Status(models.TextChoices):
        AVAILABLE = "Available", "Available"
        ON_LOAN = "On_Loan", "On loan"
        UNDER_MAINTENANCE = "Under_Maintenance", "Under maintenance"
        RETIRED = "Retired", "Retired"

    asset_id = models.AutoField(primary_key=True)
    type = models.ForeignKey(
        EquipmentType,
        db_column="type_id",
        on_delete=models.PROTECT,
        related_name="assets",
    )
    asset_identifier = models.CharField(max_length=100)
    name = models.CharField(max_length=255)
    serial_number = models.CharField(max_length=100, blank=True, default="")
    acquisition_date = models.DateField(null=True, blank=True)
    status = models.CharField(
        max_length=20,
        choices=Status.choices,
        default=Status.AVAILABLE,
    )
    is_deleted = models.BooleanField(default=False)

    class Meta:
        constraints = (
            UniqueConstraint(
                Lower("asset_identifier"),
                name="inventory_asset_identifier_ci_unique",
            ),
            CheckConstraint(
                condition=Q(asset_identifier=Trim("asset_identifier"))
                & ~Q(asset_identifier=""),
                name="inventory_asset_identifier_trimmed_nonempty",
            ),
            CheckConstraint(
                condition=Q(name=Trim("name")) & ~Q(name=""),
                name="inventory_asset_name_trimmed_nonempty",
            ),
        )

    def save(self, *args, **kwargs):
        self.asset_identifier = normalize_text(self.asset_identifier)
        if not self.asset_identifier:
            self.asset_identifier = reserve_asset_identifiers(1)[0]
        self.name = normalize_text(self.name)
        self.serial_number = normalize_text(self.serial_number)
        super().save(*args, **kwargs)

    def __str__(self):
        return self.asset_identifier
