from django.urls import path

from . import views
from .analytics import AnalyticsOptions, LendingAnalytics
from .analytics_export import AnalyticsExport
from .exports import LendingRecordsExport

urlpatterns = [
    path('analytics/exports/', AnalyticsExport.as_view(), name='analytics-export'),
    path('analytics/options/', AnalyticsOptions.as_view(), name='analytics-options'),
    path('analytics/lending/', LendingAnalytics.as_view(), name='analytics-lending'),
    path("analytics/years/", views.AnalyticsYears.as_view(), name="analytics-years"),
    path(
        "analytics/utilization/",
        views.UtilizationAnalytics.as_view(),
        name="analytics-utilization",
    ),
    path(
        "analytics/borrowing/",
        views.BorrowingAnalytics.as_view(),
        name="analytics-borrowing",
    ),
    path(
        "analytics/borrowers/",
        views.BorrowerAnalytics.as_view(),
        name="analytics-borrowers",
    ),
    path("loans/", views.LoanList.as_view(), name="loan-list"),
    path("loans/export/", LendingRecordsExport.as_view(), name="loan-export"),
    path("loans/<int:pk>/", views.LoanDetail.as_view(), name="loan-detail"),
    path("loans/<int:pk>/return/", views.LoanReturn.as_view(), name="loan-return"),
    path(
        "borrowers/annual-import/",
        views.AnnualBorrowerRosterImport.as_view(),
        name="borrower-annual-import",
    ),
    path("borrowers/", views.BorrowerList.as_view(), name="borrower-list"),
    path(
        "borrowers/<int:pk>/damage-flags/",
        views.BorrowerDamageFlagListCreate.as_view(),
        name="borrower-damage-flag-list",
    ),
    path(
        "borrowers/<int:pk>/damage-flags/<int:damage_flag_id>/",
        views.BorrowerDamageFlagDetail.as_view(),
        name="borrower-damage-flag-detail",
    ),
    path("borrowers/<int:pk>/", views.BorrowerDetail.as_view(), name="borrower-detail"),
]
