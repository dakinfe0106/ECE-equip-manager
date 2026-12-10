from django.db.models import CharField, Count, Exists, OuterRef, Q, Subquery, Value
from django.db.models.functions import Concat
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import generics, status
from rest_framework.exceptions import NotFound, ValidationError
from rest_framework.pagination import PageNumberPagination
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from equipmanager.excel import excel_response
from inventory.models import Asset

from .analytics_reports import (
    available_loan_years,
    borrower_activity,
    borrowing_summary,
    utilization_report,
)
from .annual_borrower_import import (
    AnnualBorrowerImportError,
    import_annual_borrower_roster,
)
from .models import AnnualBorrowerRosterEntry, Borrower, DamageFlag, Loan
from .permissions import BorrowerListPermissions, LoanReadPermissions
from .serializers import (
    AnalyticsQuerySerializer,
    BorrowerCreateSerializer,
    BorrowerDetailSerializer,
    BorrowerListSerializer,
    BorrowerUpdateSerializer,
    DamageFlagResolutionSerializer,
    DamageFlagSerializer,
    DamageFlagUpdateSerializer,
    DamageFlagWriteSerializer,
    LoanCheckoutSerializer,
    LoanExtensionSerializer,
    LoanListSerializer,
    LoanQuerySerializer,
    LoanReturnSerializer,
)
from .services import (
    CheckoutRuleError,
    DamageFlagRuleError,
    LoanExtensionRuleError,
    LoanReturnRuleError,
    checkout_asset,
    damage_flag_summary,
    extend_loan,
    record_damage_flag,
    resolve_damage_flag,
    return_loan,
    update_damage_flag,
)


class BorrowerPagination(PageNumberPagination):
    page_size = 20


class BorrowerList(generics.ListCreateAPIView):
    serializer_class = BorrowerListSerializer
    pagination_class = BorrowerPagination
    permission_classes = (BorrowerListPermissions,)

    def get_serializer_class(self):
        if self.request.method == "POST":
            return BorrowerCreateSerializer
        return BorrowerListSerializer

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        borrower = serializer.save()
        return Response(
            BorrowerListSerializer(
                borrower, context=self.get_serializer_context()
            ).data,
            status=status.HTTP_201_CREATED,
        )

    def get_queryset(self):
        today = timezone.localdate()
        roster_entries = AnnualBorrowerRosterEntry.objects.filter(
            borrower_id=OuterRef("pk")
        )
        borrowers = Borrower.objects.filter(is_deleted=False).annotate(
            active_loans_count=Count(
                "loan",
                filter=Q(loan__actual_return_date__isnull=True),
                distinct=True,
            ),
            unresolved_damage_flag_count=Count(
                "damage_flags",
                filter=Q(
                    damage_flags__status=DamageFlag.Status.UNRESOLVED,
                    damage_flags__reviewed_at__isnull=False,
                ),
                distinct=True,
            ),
            has_overdue_loan=Exists(
                Loan.objects.filter(
                    borrower_id=OuterRef("pk"),
                    actual_return_date__isnull=True,
                    expected_return_date__lt=today,
                )
            ),
            is_annual_authorized=Exists(
                roster_entries.filter(annual_roster__is_current=True)
            ),
            imported_username=Subquery(
                roster_entries.order_by("-annual_roster__year").values("username")[:1]
            ),
        )
        search = self.request.query_params.get("search", "").strip()
        if search:
            borrowers = borrowers.annotate(
                full_name=Concat(
                    "first_name",
                    Value(" "),
                    "last_name",
                    output_field=CharField(),
                )
            ).filter(
                Q(unb_id__icontains=search)
                | Q(display_name__icontains=search)
                | Q(first_name__icontains=search)
                | Q(last_name__icontains=search)
                | Q(full_name__icontains=search)
                | Q(imported_username__icontains=search)
            )
        eligibility = self.request.query_params.get("eligibility_status", "")
        standing = self.request.query_params.get("standing", "")
        active_loans = self.request.query_params.get("active_loans", "")

        ineligible_condition = (
            Q(has_overdue_loan=True)
            | Q(unresolved_damage_flag_count__gte=3)
            | Q(is_annual_authorized=False)
        )
        unknown_input_condition = (
            Q(has_overdue_loan__isnull=True)
            | Q(unresolved_damage_flag_count__isnull=True)
            | Q(is_annual_authorized__isnull=True)
        )
        no_known_restriction_condition = (
            Q(has_overdue_loan=False)
            & (
                Q(unresolved_damage_flag_count__lt=3)
                | Q(unresolved_damage_flag_count__isnull=True)
            )
            & (
                Q(is_annual_authorized=True)
                | Q(is_annual_authorized__isnull=True)
            )
        )
        unavailable_condition = unknown_input_condition & no_known_restriction_condition

        if eligibility == "eligible":
            borrowers = borrowers.filter(
                has_overdue_loan=False,
                unresolved_damage_flag_count__lt=3,
                is_annual_authorized=True,
            )
        elif eligibility == "ineligible":
            borrowers = borrowers.filter(ineligible_condition)
        elif eligibility == "unavailable":
            borrowers = borrowers.filter(unavailable_condition)
        elif eligibility:
            raise ValidationError(
                {"eligibility_status": "Invalid eligibility status."}
            )

        standing_filters = {
            "good_standing": Q(
                has_overdue_loan=False,
                unresolved_damage_flag_count=0,
            ),
            "first_warning": Q(
                has_overdue_loan=False,
                unresolved_damage_flag_count=1,
            ),
            "final_warning": Q(
                has_overdue_loan=False,
                unresolved_damage_flag_count=2,
            ),
            "restricted": Q(
                has_overdue_loan=False,
                unresolved_damage_flag_count__gte=3,
            ),
            "overdue": Q(has_overdue_loan=True),
            "not_available": Q(pk__in=[]),
        }

        if standing:
            if standing not in standing_filters:
                raise ValidationError(
                    {"standing": "Invalid borrower standing."}
                )
            borrowers = borrowers.filter(standing_filters[standing])

        if active_loans == "has_loans":
            borrowers = borrowers.filter(active_loans_count__gt=0)
        elif active_loans == "no_loans":
            borrowers = borrowers.filter(active_loans_count=0)
        elif active_loans:
            raise ValidationError(
                {"active_loans": "Invalid active loans filter."}
            )

        return borrowers.order_by("borrower_id")


class AnnualBorrowerRosterImport(APIView):
    permission_classes = (BorrowerListPermissions,)

    def post(self, request):
        upload = request.FILES.get("file")
        if upload is None:
            raise ValidationError({"file": "Select a .txt or .csv file to upload."})
        try:
            result = import_annual_borrower_roster(
                file_name=upload.name,
                content=upload.read(),
                technician=request.user,
            )
        except AnnualBorrowerImportError as error:
            return Response(error.errors, status=status.HTTP_400_BAD_REQUEST)
        return Response(result, status=status.HTTP_200_OK)


class LoanList(generics.ListCreateAPIView):
    serializer_class = LoanListSerializer
    permission_classes = (LoanReadPermissions,)
    pagination_class = None

    def get_serializer_class(self):
        if self.request.method == "POST":
            return LoanCheckoutSerializer
        return LoanListSerializer

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            loan = checkout_asset(**serializer.validated_data)
        except Asset.DoesNotExist as error:
            raise NotFound("Asset not found.") from error
        except Borrower.DoesNotExist as error:
            raise NotFound("Borrower not found.") from error
        except CheckoutRuleError as error:
            raise ValidationError(error.errors) from error
        self.today = loan.checkout_date
        return Response(
            LoanListSerializer(loan, context=self.get_serializer_context()).data,
            status=status.HTTP_201_CREATED,
        )

    def get_queryset(self):
        # Treat explicit blank filters as invalid, rather than omitted HTML fields.
        query = LoanQuerySerializer(data=self.request.query_params.dict())
        query.is_valid(raise_exception=True)
        params = query.validated_data
        self.today = timezone.localdate()
        loans = Loan.objects.select_related("borrower", "asset", "asset__type").annotate(
            borrower_imported_username=Subquery(
                AnnualBorrowerRosterEntry.objects.filter(
                    borrower_id=OuterRef("borrower_id")
                )
                .order_by("-annual_roster__year")
                .values("username")[:1]
            )
        )
        if "asset_id" in params:
            loans = loans.filter(asset_id=params["asset_id"])
        if "borrower_unb_id" in params:
            loans = loans.filter(borrower__unb_id=params["borrower_unb_id"])

        status_param = params.get("status")
        if status_param == "returned":
            loans = loans.filter(actual_return_date__isnull=False)
        elif status_param in ("on_loan", "overdue"):
            loans = loans.filter(actual_return_date__isnull=True)
            if status_param == "overdue":
                loans = loans.filter(expected_return_date__lt=self.today)
        if "expected_return_from" in params:
            loans = loans.filter(
                expected_return_date__gte=params["expected_return_from"]
            )
        if "expected_return_to" in params:
            loans = loans.filter(expected_return_date__lte=params["expected_return_to"])
        asset_statuses = {
            "available": Asset.Status.AVAILABLE,
            "on_loan": Asset.Status.ON_LOAN,
            "under_maintenance": Asset.Status.UNDER_MAINTENANCE,
            "retired": Asset.Status.RETIRED,
        }
        if "asset_status" in params:
            loans = loans.filter(asset__status=asset_statuses[params["asset_status"]])
        search = params.get("search", "")
        if search:
            loans = loans.alias(
                borrower_full_name=Concat(
                    "borrower__first_name",
                    Value(" "),
                    "borrower__last_name",
                    output_field=CharField(),
                )
            ).filter(
                Q(borrower__display_name__icontains=search)
                | Q(borrower__first_name__icontains=search)
                | Q(borrower__last_name__icontains=search)
                | Q(borrower_full_name__icontains=search)
                | Q(borrower_imported_username__icontains=search)
                | Q(borrower__unb_id__icontains=search)
                | Q(asset__name__icontains=search)
                | Q(asset__asset_identifier__icontains=search)
            )
        return loans.order_by("loan_id")

    def get_serializer_context(self):
        context = super().get_serializer_context()
        if hasattr(self, "today"):
            context["today"] = self.today
        return context


class LoanDetail(APIView):
    permission_classes = (LoanReadPermissions,)

    def patch(self, request, pk):
        serializer = LoanExtensionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            loan = extend_loan(loan_id=pk, **serializer.validated_data)
        except Loan.DoesNotExist as error:
            raise NotFound("Loan not found.") from error
        except LoanExtensionRuleError as error:
            raise ValidationError(error.errors) from error
        return Response(
            LoanListSerializer(loan, context={"today": timezone.localdate()}).data
        )


class LoanReturn(APIView):
    permission_classes = (LoanReadPermissions,)

    def post(self, request, pk):
        serializer = LoanReturnSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            loan = return_loan(loan_id=pk, **serializer.validated_data)
        except Loan.DoesNotExist as error:
            raise NotFound("Loan not found.") from error
        except LoanReturnRuleError as error:
            raise ValidationError(error.errors) from error
        return Response(
            {
                "loan": LoanListSerializer(
                    loan, context={"today": timezone.localdate()}
                ).data,
                "maintenance_required": (
                    loan.return_condition == Loan.ReturnCondition.DAMAGED
                ),
            },
            status=status.HTTP_200_OK,
        )


class BorrowerDetail(generics.RetrieveUpdateAPIView):
    permission_classes = (BorrowerListPermissions,)
    queryset = (
        Borrower.objects.filter(is_deleted=False)
        .prefetch_related("certifications")
        .annotate(
            active_loans_count=Count(
                "loan",
                filter=Q(loan__actual_return_date__isnull=True),
                distinct=True,
            ),
            unresolved_damage_flag_count=Count(
                "damage_flags",
                filter=Q(
                    damage_flags__status=DamageFlag.Status.UNRESOLVED,
                    damage_flags__reviewed_at__isnull=False,
                ),
            )
        )
    )

    def get_serializer_class(self):
        if self.request.method in ("PUT", "PATCH"):
            return BorrowerUpdateSerializer
        return BorrowerDetailSerializer

    def update(self, request, *args, **kwargs):
        super().update(request, *args, **kwargs)
        instance = self.get_object()
        serializer = BorrowerDetailSerializer(
            instance, context=self.get_serializer_context()
        )
        return Response(serializer.data)


class BorrowerDamageFlagListCreate(APIView):
    permission_classes = (BorrowerListPermissions,)

    def get(self, request, pk):
        borrower = get_object_or_404(Borrower, borrower_id=pk, is_deleted=False)
        flags = list(
            DamageFlag.objects.filter(borrower=borrower)
            .select_related("borrower", "asset", "reviewed_by", "resolved_by")
            .annotate(
                borrower_imported_username=Subquery(
                    AnnualBorrowerRosterEntry.objects.filter(
                        borrower_id=OuterRef("borrower_id")
                    )
                    .order_by("-annual_roster__year")
                    .values("username")[:1]
                )
            )
            .order_by("-incident_date", "-created_at", "-damage_flag_id")
        )
        return Response(
            {
                "count": len(flags),
                "results": DamageFlagSerializer(flags, many=True).data,
                "summary": damage_flag_summary(borrower=borrower),
            }
        )

    def post(self, request, pk):
        get_object_or_404(Borrower, borrower_id=pk, is_deleted=False)
        serializer = DamageFlagWriteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            flag, summary = record_damage_flag(
                borrower_id=pk,
                technician=request.user,
                data=dict(serializer.validated_data),
            )
        except Borrower.DoesNotExist as error:
            raise NotFound("Borrower not found.") from error
        except DamageFlagRuleError as error:
            raise ValidationError(error.errors) from error

        flag = DamageFlag.objects.select_related(
            "borrower", "asset", "reviewed_by", "resolved_by"
        ).get(pk=flag.pk)
        return Response(
            {
                "damage_flag": DamageFlagSerializer(flag).data,
                "summary": summary,
            },
            status=status.HTTP_201_CREATED,
        )


class BorrowerDamageFlagDetail(APIView):
    permission_classes = (BorrowerListPermissions,)

    def patch(self, request, pk, damage_flag_id):
        borrower = get_object_or_404(Borrower, borrower_id=pk, is_deleted=False)
        existing_flag = get_object_or_404(
            DamageFlag.objects.filter(borrower=borrower),
            damage_flag_id=damage_flag_id,
        )
        serializer = DamageFlagUpdateSerializer(
            data=request.data,
            partial=True,
            context={"current_asset_id": existing_flag.asset_id},
        )
        serializer.is_valid(raise_exception=True)
        try:
            flag, summary = update_damage_flag(
                borrower_id=pk,
                damage_flag_id=damage_flag_id,
                technician=request.user,
                data=serializer.validated_data,
            )
        except (Borrower.DoesNotExist, DamageFlag.DoesNotExist) as error:
            raise NotFound("Damage flag not found for this borrower.") from error
        except DamageFlagRuleError as error:
            raise ValidationError(error.errors) from error

        return Response(
            {
                "damage_flag": DamageFlagSerializer(flag).data,
                "summary": summary,
            }
        )

    def post(self, request, pk, damage_flag_id):
        borrower = get_object_or_404(Borrower, borrower_id=pk, is_deleted=False)
        get_object_or_404(
            DamageFlag.objects.filter(borrower=borrower),
            damage_flag_id=damage_flag_id,
        )
        serializer = DamageFlagResolutionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            flag, summary = resolve_damage_flag(
                borrower_id=pk,
                damage_flag_id=damage_flag_id,
                technician=request.user,
                resolution_reason=serializer.validated_data["resolution_reason"],
            )
        except (Borrower.DoesNotExist, DamageFlag.DoesNotExist) as error:
            raise NotFound("Damage flag not found for this borrower.") from error
        except DamageFlagRuleError as error:
            raise ValidationError(error.errors) from error

        return Response(
            {
                "damage_flag": DamageFlagSerializer(flag).data,
                "summary": summary,
            }
        )


def _analytics_params(request):
    serializer = AnalyticsQuerySerializer(data=request.query_params)
    serializer.is_valid(raise_exception=True)
    return serializer.validated_data


class AnalyticsYears(APIView):
    permission_classes = (IsAuthenticated,)

    def get(self, request):
        return Response({"years": available_loan_years()})


class UtilizationAnalytics(APIView):
    permission_classes = (IsAuthenticated,)

    def get(self, request):
        params = _analytics_params(request)
        rows = utilization_report(
            year=params.get("year"),
            category_id=params.get("category_id"),
            equipment_type_id=params.get("equipment_type_id"),
        )
        if params.get("export") == "xlsx":
            return excel_response(
                filename="equipment-utilization.xlsx",
                sheet_title="Utilization",
                headers=(
                    "Asset ID",
                    "Asset Name",
                    "Category",
                    "Equipment Type",
                    "Loan Count",
                    "Total Loan Days",
                    "Average Loan Days",
                ),
                rows=(
                    (
                        row["asset_identifier"],
                        row["asset_name"],
                        row["category_name"],
                        row["equipment_type_name"],
                        row["loan_count"],
                        row["total_loan_days"],
                        row["average_loan_days"],
                    )
                    for row in rows
                ),
            )
        return Response({"year": params.get("year"), "results": rows})


class BorrowingAnalytics(APIView):
    permission_classes = (IsAuthenticated,)

    def get(self, request):
        params = _analytics_params(request)
        summary = borrowing_summary(
            year=params.get("year"),
            category_id=params.get("category_id"),
            equipment_type_id=params.get("equipment_type_id"),
        )
        if params.get("export") == "xlsx":
            return excel_response(
                filename="borrowing-activity.xlsx",
                sheet_title="Borrowing Activity",
                headers=(
                    "Year",
                    "Total Loans",
                    "Completed Loans",
                    "Active Loans",
                    "Overdue Loans",
                    "Returned Intact",
                    "Returned Damaged",
                ),
                rows=((
                    params.get("year") or "All years",
                    summary["total_loans"],
                    summary["completed_loans"],
                    summary["active_loans"],
                    summary["overdue_loans"],
                    summary["intact_returns"],
                    summary["damaged_returns"],
                ),),
            )
        return Response({"year": params.get("year"), **summary})


class BorrowerAnalytics(APIView):
    permission_classes = (BorrowerListPermissions,)

    def get(self, request):
        params = _analytics_params(request)
        rows = borrower_activity(
            year=params.get("year"),
            category_id=params.get("category_id"),
            equipment_type_id=params.get("equipment_type_id"),
            search=params.get("search", ""),
        )
        if params.get("export") == "xlsx":
            return excel_response(
                filename="borrower-activity.xlsx",
                sheet_title="Borrower Activity",
                headers=(
                    "Borrower ID",
                    "UNB ID",
                    "Borrower Name",
                    "Total Loans",
                    "Completed Loans",
                    "Active Loans",
                    "Overdue Loans",
                    "Damaged Returns",
                ),
                rows=(
                    (
                        row["borrower_id"],
                        row["unb_id"],
                        row["display_name"],
                        row["total_loans"],
                        row["completed_loans"],
                        row["active_loans"],
                        row["overdue_loans"],
                        row["damaged_returns"],
                    )
                    for row in rows
                ),
            )
        return Response({"year": params.get("year"), "results": rows})
