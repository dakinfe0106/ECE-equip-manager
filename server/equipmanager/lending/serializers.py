from django.db import transaction
from rest_framework import serializers

from inventory.models import Asset, Certification
from inventory.serializers import CertificationSerializer

from .models import (
    AnnualBorrowerRosterEntry,
    Borrower,
    DamageFlag,
    Loan,
    borrower_display_name,
)
from .services import (
    borrower_restriction_status,
    borrower_restriction_summary,
    damage_warning_level_for_count,
)


class AnalyticsQuerySerializer(serializers.Serializer):
    year = serializers.IntegerField(required=False, min_value=1, max_value=9999)
    category_id = serializers.IntegerField(required=False, min_value=1)
    equipment_type_id = serializers.IntegerField(required=False, min_value=1)
    search = serializers.CharField(required=False, allow_blank=True, trim_whitespace=True)
    export = serializers.ChoiceField(required=False, choices=("xlsx",))


def certification_ids_field():
    return serializers.PrimaryKeyRelatedField(
        queryset=Certification.objects.all(),
        many=True,
        required=False,
        allow_empty=True,
        write_only=True,
    )


def reject_duplicate_certifications(certifications):
    ids = [certification.certification_id for certification in certifications]
    if len(ids) != len(set(ids)):
        raise serializers.ValidationError(
            "Do not include the same certification more than once."
        )
    return certifications
def latest_imported_username(borrower):
    if hasattr(borrower, "imported_username"):
        return borrower.imported_username or ""
    return (
        AnnualBorrowerRosterEntry.objects.filter(borrower=borrower)
        .order_by("-annual_roster__year")
        .values_list("username", flat=True)
        .first()
        or ""
    )


def borrower_restriction_summary_for_serialization(borrower):
    summary = getattr(borrower, "_restriction_summary", None)
    if summary is None:
        if (
            hasattr(borrower, "unresolved_damage_flag_count")
            and hasattr(borrower, "has_overdue_loan")
            and hasattr(borrower, "is_annual_authorized")
        ):
            summary = borrower_restriction_status(
                unresolved_damage_flag_count=borrower.unresolved_damage_flag_count,
                has_overdue_loan=borrower.has_overdue_loan,
                is_annual_authorized=borrower.is_annual_authorized,
            )
        else:
            summary = borrower_restriction_summary(borrower=borrower)
        borrower._restriction_summary = summary
    return summary


class BorrowerListSerializer(serializers.ModelSerializer):
    active_loans_count = serializers.SerializerMethodField()
    display_name = serializers.SerializerMethodField()
    username = serializers.SerializerMethodField()
    eligibility_status = serializers.SerializerMethodField()
    standing = serializers.SerializerMethodField()

    class Meta:
        model = Borrower
        fields = (
            "borrower_id",
            "unb_id",
            "display_name",
            "first_name",
            "last_name",
            "username",
            "active_loans_count",
            "eligibility_status",
            "standing",
        )
        read_only_fields = fields

    def get_username(self, borrower):
        return latest_imported_username(borrower)

    def get_display_name(self, borrower):
        return borrower_display_name(
            borrower,
            imported_username=latest_imported_username(borrower),
        )

    def get_active_loans_count(self, borrower):
        if hasattr(borrower, "active_loans_count"):
            return borrower.active_loans_count
        return Loan.objects.filter(
            borrower=borrower,
            actual_return_date__isnull=True,
        ).count()

    def get_eligibility_status(self, borrower):
        return borrower_restriction_summary_for_serialization(borrower)[
            "eligibility_status"
        ]

    def get_standing(self, borrower):
        return borrower_restriction_summary_for_serialization(borrower)["standing"]


class BorrowerCreateSerializer(serializers.ModelSerializer):
    unb_id = serializers.CharField(
        max_length=100,
        trim_whitespace=True,
        error_messages={
            "blank": "Enter a UNB ID.",
            "required": "Enter a UNB ID.",
        },
    )
    first_name = serializers.CharField(
        max_length=255,
        required=False,
        allow_blank=True,
        trim_whitespace=True,
        error_messages={
            "blank": "Enter a first name.",
        },
    )
    last_name = serializers.CharField(
        max_length=255,
        required=False,
        allow_blank=True,
        default="",
        trim_whitespace=True,
    )
    certification_ids = certification_ids_field()
    display_name = serializers.CharField(
        max_length=255,
        required=False,
        allow_blank=True,
        trim_whitespace=True,
    )

    class Meta:
        model = Borrower
        fields = (
            "borrower_id",
            "unb_id",
            "display_name",
            "first_name",
            "last_name",
            "is_manual_enrollment",
            "certification_ids",
        )
        read_only_fields = ("borrower_id", "is_manual_enrollment")

    def validate_unb_id(self, value):
        trimmed = value.strip()
        if not trimmed:
            raise serializers.ValidationError("Enter a UNB ID.")
        if Borrower.objects.filter(unb_id=trimmed).exists():
            raise serializers.ValidationError(
                "A borrower with this UNB ID already exists."
            )
        return trimmed

    def validate_first_name(self, value):
        trimmed = value.strip()
        return trimmed

    def validate_last_name(self, value):
        return value.strip() if value else ""

    def validate_display_name(self, value):
        trimmed = value.strip()
        if not trimmed:
            raise serializers.ValidationError("Enter a borrower name.")
        return trimmed

    def validate(self, attrs):
        display_name = attrs.get("display_name", "")
        first_name = attrs.get("first_name", "")
        last_name = attrs.get("last_name", "")

        if display_name:
            if first_name or last_name:
                raise serializers.ValidationError(
                    {"display_name": "Provide either display_name or legacy name fields, not both."}
                )
            attrs["first_name"] = display_name
            attrs["last_name"] = ""
        else:
            first_name = first_name.strip()
            last_name = last_name.strip()
            if not first_name:
                raise serializers.ValidationError(
                    {"first_name": "Enter a borrower name."}
                )
            attrs["display_name"] = " ".join(
                name for name in (first_name, last_name) if name
            )
        return attrs

    def validate_certification_ids(self, certifications):
        return reject_duplicate_certifications(certifications)

    @transaction.atomic
    def create(self, validated_data):
        certifications = validated_data.pop("certification_ids", [])
        validated_data["is_manual_enrollment"] = True
        borrower = super().create(validated_data)
        borrower.certifications.set(certifications)
        return borrower


class BorrowerUpdateSerializer(serializers.ModelSerializer):
    display_name = serializers.CharField(
        max_length=255,
        required=False,
        allow_blank=True,
        trim_whitespace=True,
    )
    first_name = serializers.CharField(
        max_length=255,
        required=False,
        trim_whitespace=True,
    )
    last_name = serializers.CharField(
        max_length=255, required=False, allow_blank=True, trim_whitespace=True
    )
    certification_ids = certification_ids_field()

    class Meta:
        model = Borrower
        fields = ("display_name", "first_name", "last_name", "certification_ids")

    def validate_display_name(self, value):
        trimmed = value.strip()
        if not trimmed:
            raise serializers.ValidationError("Enter a borrower name.")
        return trimmed

    def validate_last_name(self, value):
        return value.strip() if value else ""

    def validate_certification_ids(self, certifications):
        return reject_duplicate_certifications(certifications)

    @transaction.atomic
    def update(self, instance, validated_data):
        certifications = validated_data.pop("certification_ids", None)
        borrower = super().update(instance, validated_data)
        if certifications is not None:
            borrower.certifications.set(certifications)
        return borrower

    def validate(self, attrs):
        legacy_name_fields = "first_name" in attrs or "last_name" in attrs
        if "display_name" in attrs and legacy_name_fields:
            raise serializers.ValidationError(
                {"display_name": "Provide either display_name or legacy name fields, not both."}
            )
        if legacy_name_fields:
            first_name = attrs.get("first_name", self.instance.first_name)
            last_name = attrs.get("last_name", self.instance.last_name)
            attrs["display_name"] = " ".join(
                name for name in (first_name.strip(), last_name.strip()) if name
            )
        return attrs

class LoanCheckoutSerializer(serializers.Serializer):
    asset_id = serializers.IntegerField(min_value=1)
    borrower_id = serializers.IntegerField(min_value=1)
    expected_return_date = serializers.DateField(input_formats=["%Y-%m-%d"])

    def to_internal_value(self, data):
        if hasattr(data, "keys"):
            unknown = set(data.keys()) - set(self.fields)
            if unknown:
                raise serializers.ValidationError(
                    {field: "This field is not accepted." for field in sorted(unknown)}
                )
        return super().to_internal_value(data)


class LoanExtensionSerializer(serializers.Serializer):
    expected_return_date = serializers.DateField(input_formats=["%Y-%m-%d"])

    def to_internal_value(self, data):
        if hasattr(data, "keys"):
            unknown = set(data.keys()) - set(self.fields)
            if unknown:
                raise serializers.ValidationError(
                    {field: "This field is not accepted." for field in sorted(unknown)}
                )
        return super().to_internal_value(data)


class LoanReturnSerializer(serializers.Serializer):
    actual_return_date = serializers.DateField(input_formats=["%Y-%m-%d"])
    return_condition = serializers.ChoiceField(choices=Loan.ReturnCondition.choices)

    def to_internal_value(self, data):
        if hasattr(data, "keys"):
            unknown = set(data.keys()) - set(self.fields)
            if unknown:
                raise serializers.ValidationError(
                    {field: "This field is not accepted." for field in sorted(unknown)}
                )
        values = super().to_internal_value(data)
        if data["actual_return_date"] != values["actual_return_date"].isoformat():
            raise serializers.ValidationError(
                {"actual_return_date": "Use the YYYY-MM-DD format."}
            )
        return values


class LoanQuerySerializer(serializers.Serializer):
    asset_id = serializers.IntegerField(required=False, min_value=1)
    borrower_unb_id = serializers.CharField(
        required=False,
        allow_blank=False,
        max_length=100,
        trim_whitespace=True,
    )
    status = serializers.ChoiceField(
        choices=("on_loan", "overdue", "returned"), required=False
    )
    expected_return_from = serializers.DateField(
        input_formats=["%Y-%m-%d"], required=False
    )
    expected_return_to = serializers.DateField(
        input_formats=["%Y-%m-%d"], required=False
    )
    asset_status = serializers.ChoiceField(
        choices=("available", "on_loan", "under_maintenance", "retired"), required=False
    )
    search = serializers.CharField(required=False, allow_blank=True)

    def validate(self, attrs):
        start = attrs.get("expected_return_from")
        end = attrs.get("expected_return_to")
        if start and end and start > end:
            raise serializers.ValidationError(
                {"expected_return_to": "Must be on or after expected_return_from."}
            )
        return attrs


class LoanListSerializer(serializers.ModelSerializer):
    asset_identifier = serializers.CharField(
        source="asset.asset_identifier",
        read_only=True,
    )
    equipment_name = serializers.CharField(
        source="asset.name",
        read_only=True,
    )
    borrower_unb_id = serializers.CharField(
        source="borrower.unb_id",
        read_only=True,
    )
    borrower_name = serializers.SerializerMethodField()
    status = serializers.SerializerMethodField()

    class Meta:
        model = Loan
        fields = (
            "loan_id",
            "asset_id",
            "asset_identifier",
            "equipment_name",
            "borrower_id",
            "borrower_unb_id",
            "borrower_name",
            "checkout_date",
            "expected_return_date",
            "actual_return_date",
            "return_condition",
            "status",
        )
        read_only_fields = fields

    def get_borrower_name(self, obj):
        return borrower_display_name(
            obj.borrower,
            imported_username=getattr(obj, "borrower_imported_username", None),
        )

    def get_status(self, obj):
        if obj.actual_return_date is not None:
            return "returned"
        if obj.expected_return_date < self.context["today"]:
            return "overdue"
        return "on_loan"


class BorrowerDetailSerializer(serializers.ModelSerializer):
    display_name = serializers.SerializerMethodField()
    username = serializers.SerializerMethodField()
    active_loans_count = serializers.SerializerMethodField()
    eligibility_status = serializers.SerializerMethodField()
    standing = serializers.SerializerMethodField()
    unresolved_damage_flag_count = serializers.IntegerField(read_only=True)
    damage_warning_level = serializers.SerializerMethodField()
    damage_eligible = serializers.SerializerMethodField()
    certifications = CertificationSerializer(many=True, read_only=True)

    class Meta:
        model = Borrower
        fields = (
            "borrower_id",
            "unb_id",
            "display_name",
            "first_name",
            "last_name",
            "username",
            "active_loans_count",
            "eligibility_status",
            "standing",
            "negligent_damage_flag",
            "unresolved_damage_flag_count",
            "damage_warning_level",
            "damage_eligible",
            "is_manual_enrollment",
            "certifications",
        )
        read_only_fields = fields

    def get_damage_warning_level(self, borrower):
        return damage_warning_level_for_count(borrower.unresolved_damage_flag_count)

    def get_display_name(self, borrower):
        return borrower_display_name(
            borrower,
            imported_username=latest_imported_username(borrower),
        )

    def get_damage_eligible(self, borrower):
        return borrower.unresolved_damage_flag_count < 3

    def get_active_loans_count(self, borrower):
        if hasattr(borrower, "active_loans_count"):
            return borrower.active_loans_count
        return Loan.objects.filter(
            borrower=borrower,
            actual_return_date__isnull=True,
        ).count()

    def get_eligibility_status(self, borrower):
        return borrower_restriction_summary_for_serialization(borrower)[
            "eligibility_status"
        ]

    def get_standing(self, borrower):
        return borrower_restriction_summary_for_serialization(borrower)["standing"]

    def get_username(self, borrower):
        return latest_imported_username(borrower)


class DamageFlagWriteSerializer(serializers.Serializer):
    equipment_id = serializers.PrimaryKeyRelatedField(
        source="asset",
        queryset=Asset.objects.filter(
            is_deleted=False,
            type__is_deleted=False,
            type__category__is_deleted=False,
        ),
    )
    incident_date = serializers.DateField()
    reason = serializers.CharField(max_length=1000)
    notes = serializers.CharField(required=False, allow_blank=True, default="")
    reviewed = serializers.BooleanField(write_only=True)

    def to_internal_value(self, data):
        self._reject_unknown_fields(data)
        return super().to_internal_value(data)

    def validate_reviewed(self, value):
        if value is not True:
            raise serializers.ValidationError(
                "The incident must be reviewed before it can be recorded."
            )
        return value

    def validate_reason(self, value):
        if not value.strip():
            raise serializers.ValidationError("Reason is required.")
        return value.strip()

    def _reject_unknown_fields(self, data):
        if not hasattr(data, "keys"):
            return
        unknown = set(data.keys()) - set(self.fields)
        if unknown:
            raise serializers.ValidationError(
                {field: "This field is not accepted." for field in sorted(unknown)}
            )


class DamageFlagUpdateSerializer(serializers.Serializer):
    equipment_id = serializers.PrimaryKeyRelatedField(
        source="asset",
        queryset=Asset.objects.filter(
            is_deleted=False,
            type__is_deleted=False,
            type__category__is_deleted=False,
        ),
        required=False,
    )
    incident_date = serializers.DateField(required=False)
    reason = serializers.CharField(max_length=1000, required=False)
    notes = serializers.CharField(required=False, allow_blank=True)

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        current_asset_id = self.context.get("current_asset_id")
        if current_asset_id:
            asset_field = self.fields["equipment_id"]
            asset_field.queryset = asset_field.queryset | Asset.objects.filter(
                asset_id=current_asset_id
            )

    def to_internal_value(self, data):
        if hasattr(data, "keys"):
            unknown = set(data.keys()) - set(self.fields)
            if unknown:
                raise serializers.ValidationError(
                    {field: "This field is not accepted." for field in sorted(unknown)}
                )
        return super().to_internal_value(data)

    def validate_reason(self, value):
        if not value.strip():
            raise serializers.ValidationError("Reason is required.")
        return value.strip()


class DamageFlagResolutionSerializer(serializers.Serializer):
    resolution_reason = serializers.CharField(max_length=1000)

    def to_internal_value(self, data):
        if hasattr(data, "keys"):
            unknown = set(data.keys()) - set(self.fields)
            if unknown:
                raise serializers.ValidationError(
                    {field: "This field is not accepted." for field in sorted(unknown)}
                )
        return super().to_internal_value(data)

    def validate_resolution_reason(self, value):
        if not value.strip():
            raise serializers.ValidationError("Resolution reason is required.")
        return value.strip()


class DamageFlagSerializer(serializers.ModelSerializer):
    borrower_id = serializers.IntegerField(
        source="borrower.borrower_id", read_only=True
    )
    borrower_name = serializers.SerializerMethodField()
    equipment_id = serializers.IntegerField(source="asset.asset_id", read_only=True)
    equipment_name = serializers.CharField(source="asset.name", read_only=True)
    reviewed = serializers.SerializerMethodField()
    reviewed_by = serializers.CharField(source="reviewed_by.username", read_only=True)
    resolved_by = serializers.CharField(
        source="resolved_by.username",
        read_only=True,
        allow_null=True,
    )
    resolved_by_display_name = serializers.SerializerMethodField()

    class Meta:
        model = DamageFlag
        fields = (
            "damage_flag_id",
            "borrower_id",
            "borrower_name",
            "equipment_id",
            "equipment_name",
            "incident_date",
            "reason",
            "notes",
            "status",
            "created_at",
            "updated_at",
            "reviewed",
            "reviewed_by",
            "reviewed_at",
            "resolved_by",
            "resolved_by_display_name",
            "resolved_at",
            "resolution_reason",
        )
        read_only_fields = fields

    def get_borrower_name(self, flag):
        return borrower_display_name(
            flag.borrower,
            imported_username=getattr(flag, "borrower_imported_username", None),
        )

    def get_reviewed(self, flag):
        return flag.reviewed_at is not None

    def get_resolved_by_display_name(self, flag):
        resolver = flag.resolved_by
        if resolver is None:
            return None
        full_name = " ".join(
            name for name in (resolver.first_name, resolver.last_name) if name
        ).strip()
        return full_name or resolver.username