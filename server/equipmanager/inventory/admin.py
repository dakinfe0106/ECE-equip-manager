
from django.contrib import admin

from .models import Asset, Category, Certification, EquipmentType


@admin.register(Category)
class CategoryAdmin(admin.ModelAdmin):
    list_display = ("name", "is_deleted")
    search_fields = ("name",)


@admin.register(EquipmentType)
class EquipmentTypeAdmin(admin.ModelAdmin):
    list_display = ("name", "category", "is_deleted")
    search_fields = ("name", "category__name")
    list_filter = ("category", "is_deleted")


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
