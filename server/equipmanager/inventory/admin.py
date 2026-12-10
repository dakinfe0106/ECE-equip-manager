
from django.contrib import admin
from django.core.exceptions import ValidationError
from django.db import transaction

from .models import Asset, Category, Certification, EquipmentType


@admin.register(Category)
class CategoryAdmin(admin.ModelAdmin):
    list_display = ("name", "is_deleted")
    search_fields = ("name",)
    readonly_fields = ("is_deleted",)

    def has_delete_permission(self, request, obj=None):
        return False


@admin.register(EquipmentType)
class EquipmentTypeAdmin(admin.ModelAdmin):
    list_display = ("name", "category", "is_deleted")
    search_fields = ("name", "category__name")
    list_filter = ("category", "is_deleted")
    readonly_fields = ("is_deleted",)

    def formfield_for_foreignkey(self, db_field, request, **kwargs):
        if db_field.name == "category":
            kwargs["queryset"] = Category.objects.filter(is_deleted=False)
        return super().formfield_for_foreignkey(db_field, request, **kwargs)

    def save_model(self, request, obj, form, change):
        with transaction.atomic():
            category = Category.objects.select_for_update(of=("self",)).get(
                pk=obj.category_id
            )
            if category.is_deleted:
                raise ValidationError(
                    "Restore the category before assigning equipment types to it."
                )
            obj.category = category
            super().save_model(request, obj, form, change)

    def has_delete_permission(self, request, obj=None):
        return False


@admin.register(Certification)
class CertificationAdmin(admin.ModelAdmin):
    list_display = ("name",)
    search_fields = ("name",)


@admin.register(Asset)
class AssetAdmin(admin.ModelAdmin):
    list_display = ('asset_identifier', 'name', 'serial_number', 'status', 'acquisition_date')
    search_fields = ('asset_identifier', 'name', 'serial_number')
    # Asset IDs are generated on save and cannot be changed.
    readonly_fields = ('asset_identifier',)
    list_filter = ('status', 'type__category')
