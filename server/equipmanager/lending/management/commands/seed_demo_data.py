"""Fill an empty database with clearly labelled, synthetic ECE Shop data.

Every asset ID and borrower UNB ID starts with ``DEMO-`` so demo records are
easy to recognise. The command refuses to run when the database already holds
inventory, borrowers, or loans, so it can never mix with real data or run
twice. All records are written in one transaction: on any error, nothing is
saved.

Records are created directly rather than through the checkout and return
services, because those only accept today's date and the demo needs history.
Asset statuses are set to match the generated history:

- On_Loan: exactly one open loan
- Under_Maintenance: exactly one open maintenance record
- Retired: the last maintenance record retired it; nothing is open
- Available: no open loan or maintenance record
"""

import random
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta

from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from inventory.models import Asset, Category, EquipmentType
from lending.models import Borrower, DamageFlag, Loan
from maintenance.models import MaintenanceRecord

DEMO_TECHNICIAN_USERNAME = 'demo.technician'
HISTORY_DAYS = 180

# (category, equipment type, description, asset ID code, asset name, count)
CATALOG = (
    ('Test & Measurement', 'Oscilloscopes', 'Bench digital storage oscilloscopes', 'OSC', '4-Channel Digital Oscilloscope', 10),
    ('Test & Measurement', 'Digital Multimeters', 'Handheld and bench multimeters', 'DMM', 'True-RMS Digital Multimeter', 14),
    ('Test & Measurement', 'Function Generators', 'Arbitrary waveform and function generators', 'FG', 'Dual-Channel Function Generator', 6),
    ('Test & Measurement', 'Spectrum Analyzers', 'RF spectrum analyzers', 'SA', 'RF Spectrum Analyzer', 3),
    ('Test & Measurement', 'Logic Analyzers', 'USB logic analyzers', 'LA', '16-Channel Logic Analyzer', 4),
    ('Power', 'Bench Power Supplies', 'Adjustable DC bench power supplies', 'PSU', 'Triple-Output DC Power Supply', 10),
    ('Power', 'Electronic Loads', 'Programmable DC electronic loads', 'LOAD', 'Programmable DC Electronic Load', 2),
    ('Soldering & Rework', 'Soldering Stations', 'Temperature-controlled soldering stations', 'SLD', 'Digital Soldering Station', 10),
    ('Soldering & Rework', 'Hot Air Rework Stations', 'SMD hot air rework stations', 'HAR', 'Hot Air Rework Station', 3),
    ('Microcontrollers & Dev Boards', 'Arduino Kits', 'Arduino boards with starter components', 'ARD', 'Arduino Starter Kit', 10),
    ('Microcontrollers & Dev Boards', 'Raspberry Pi Kits', 'Raspberry Pi boards with power and storage', 'RPI', 'Raspberry Pi Kit', 8),
    ('Microcontrollers & Dev Boards', 'FPGA Development Boards', 'FPGA boards for digital design labs', 'FPGA', 'FPGA Development Board', 5),
    ('Tools', 'Hand Tool Kits', 'Electronics hand tool kits', 'HTK', 'Electronics Hand Tool Kit', 6),
    ('Tools', 'Crimping Tool Kits', 'Connector crimping tool kits', 'CRMP', 'Connector Crimping Kit', 2),
    ('Computers & Networking', 'Laptops', 'Loaner laptops with lab software', 'LAP', 'Engineering Loaner Laptop', 4),
    ('Computers & Networking', 'Network Testers', 'Cable and network testers', 'NET', 'Network Cable Tester', 3),
)

FIRST_NAMES = (
    'Avery', 'Jordan', 'Riley', 'Morgan', 'Casey', 'Taylor', 'Quinn', 'Rowan',
    'Emerson', 'Hayden', 'Parker', 'Reese', 'Sawyer', 'Dakota', 'Finley',
    'Harper', 'Kendall', 'Logan', 'Micah', 'Noor', 'Priya', 'Mateo', 'Amara',
    'Kenji', 'Leila', 'Tariq', 'Ines', 'Oluwaseun', 'Mei', 'Santiago',
    'Freya', 'Arjun', 'Zara', 'Elias', 'Yara', 'Theo', 'Anika', 'Malik',
    'Sofia', 'Ravi',
)
LAST_NAMES = (
    'Abbott', 'Bergeron', 'Chen', 'Doucet', 'Ellis', 'Fraser', 'Gallant',
    'Haddad', 'Ibrahim', 'Jensen', 'Kowalski', 'LeBlanc', 'MacLean', 'Nguyen',
    'Okafor', 'Patel', 'Quigley', 'Robichaud', 'Singh', 'Thibodeau', 'Usman',
    'Vasquez', 'Whitman', 'Xu', 'Young', 'Zhang', 'Arsenault', 'Boudreau',
    'Cormier', 'Dube', 'Esposito', 'Fortin', 'Goguen', 'Hebert', 'Ito',
    'Johnson', 'Kaur', 'Landry', 'Mahmoud', 'Norris',
)
BORROWER_COUNT = 40

DAMAGE_REASONS = (
    'Cracked case',
    'Power connector bent',
    'Missing accessory cable',
    'Liquid damage',
    'Broken control knob',
)
ROUTINE_MAINTENANCE = (
    MaintenanceRecord.MaintenanceType.CALIBRATION,
    MaintenanceRecord.MaintenanceType.INSPECTION,
    MaintenanceRecord.MaintenanceType.CLEANING,
    MaintenanceRecord.MaintenanceType.PREVENTATIVE_CARE,
)

# How many assets end in each state, out of the 100 created.
OPEN_LOANS = 12
OVERDUE_OPEN_LOANS = 3
OPEN_MAINTENANCE = 4
RETIRED = 3


@dataclass
class SeedCounts:
    categories: int = 0
    equipment_types: int = 0
    assets: int = 0
    borrowers: int = 0
    loans: int = 0
    maintenance_records: int = 0
    damage_flags: int = 0


class Command(BaseCommand):
    help = (
        'Fill an empty database with synthetic demo data: 100 assets, '
        '40 borrowers, loan history, maintenance and damage flags.'
    )

    def handle(self, *args, **options):
        if (
            Asset.objects.exists()
            or Borrower.objects.exists()
            or Loan.objects.exists()
            or Category.objects.exists()
        ):
            raise CommandError(
                'The database already contains inventory, borrowers or loans. '
                'Demo data is only added to an empty database, so it never '
                'mixes with real records.'
            )

        with transaction.atomic():
            counts = DemoDataBuilder(today=timezone.localdate()).build()

        self.stdout.write(self.style.SUCCESS(
            'Demo data created: '
            f'{counts.categories} categories, '
            f'{counts.equipment_types} equipment types, '
            f'{counts.assets} assets, '
            f'{counts.borrowers} borrowers, '
            f'{counts.loans} loans, '
            f'{counts.maintenance_records} maintenance records, '
            f'{counts.damage_flags} damage flags.'
        ))


class DemoDataBuilder:
    def __init__(self, *, today):
        self.today = today
        self.history_start = today - timedelta(days=HISTORY_DAYS)
        # Fixed seed: the same day always produces the same demo data.
        self.rng = random.Random(2026)
        self.counts = SeedCounts()

    def build(self):
        self.technician = self._demo_technician()
        assets = self._create_inventory()
        self.borrowers = self._create_borrowers()

        final_states = self._assign_final_states(assets)
        for asset in assets:
            self._create_asset_history(asset, final_states[asset.asset_id])

        self._create_damage_flags()
        return self.counts

    # Users and reference data

    def _demo_technician(self):
        user_model = get_user_model()
        technician, created = user_model.objects.get_or_create(
            username=DEMO_TECHNICIAN_USERNAME,
            defaults={
                'first_name': 'Demo',
                'last_name': 'Technician',
                'role': user_model.Role.TECHNICIAN,
            },
        )
        if created:
            # Named on demo records only; nobody can sign in as this user.
            technician.set_unusable_password()
            technician.save(update_fields=['password'])
        return technician

    def _create_inventory(self):
        categories = {}
        assets = []
        for category_name, type_name, description, code, asset_name, count in CATALOG:
            if category_name not in categories:
                categories[category_name] = Category.objects.create(name=category_name)
                self.counts.categories += 1
            equipment_type = EquipmentType.objects.create(
                category=categories[category_name],
                name=type_name,
                description=description,
            )
            self.counts.equipment_types += 1
            for number in range(1, count + 1):
                assets.append(Asset.objects.create(
                    type=equipment_type,
                    asset_identifier=f'DEMO-{code}-{number:03d}',
                    name=asset_name,
                    acquisition_date=self._acquisition_date(),
                ))
        self.counts.assets = len(assets)
        return assets

    def _acquisition_date(self):
        earliest = self.history_start - timedelta(days=6 * 365)
        latest = self.history_start - timedelta(days=30)
        return earliest + timedelta(days=self.rng.randint(0, (latest - earliest).days))

    def _create_borrowers(self):
        last_names = list(LAST_NAMES)
        self.rng.shuffle(last_names)
        borrowers = [
            Borrower.objects.create(
                first_name=first_name,
                last_name=last_name,
                unb_id=f'DEMO-{1001 + index}',
            )
            for index, (first_name, last_name) in enumerate(
                zip(FIRST_NAMES[:BORROWER_COUNT], last_names, strict=True)
            )
        ]
        self.counts.borrowers = len(borrowers)
        return borrowers

    # Final state of each asset

    def _assign_final_states(self, assets):
        shuffled = list(assets)
        self.rng.shuffle(shuffled)
        states = {}
        index = 0
        for state, count in (
            ('overdue', OVERDUE_OPEN_LOANS),
            ('on_loan', OPEN_LOANS - OVERDUE_OPEN_LOANS),
            ('maintenance', OPEN_MAINTENANCE),
            ('retired', RETIRED),
        ):
            for asset in shuffled[index:index + count]:
                states[asset.asset_id] = state
            index += count
        for asset in shuffled[index:]:
            states[asset.asset_id] = 'available'
        return states

    def _create_asset_history(self, asset, final_state):
        # The final open loan or maintenance record starts on final_start;
        # all earlier history must end before it.
        if final_state == 'overdue':
            final_start = self.today - timedelta(days=self.rng.randint(20, 35))
        elif final_state == 'on_loan':
            final_start = self.today - timedelta(days=self.rng.randint(0, 10))
        elif final_state == 'maintenance':
            final_start = self.today - timedelta(days=self.rng.randint(1, 10))
        elif final_state == 'retired':
            final_start = self.today - timedelta(days=self.rng.randint(30, 90))
        else:
            final_start = self.today

        self._create_past_history(asset, until=final_start)

        if final_state in ('overdue', 'on_loan'):
            expected = (
                self.today - timedelta(days=self.rng.randint(2, 10))
                if final_state == 'overdue'
                else self.today + timedelta(days=self.rng.randint(3, 21))
            )
            self._loan(asset, final_start, expected)
            asset.status = Asset.Status.ON_LOAN
        elif final_state == 'maintenance':
            self._maintenance(
                asset,
                self.rng.choice((
                    MaintenanceRecord.MaintenanceType.REPAIR,
                    MaintenanceRecord.MaintenanceType.CALIBRATION,
                )),
                final_start,
                None,
                priority=MaintenanceRecord.Priority.HIGH,
            )
            asset.status = Asset.Status.UNDER_MAINTENANCE
        elif final_state == 'retired':
            self._maintenance(
                asset,
                MaintenanceRecord.MaintenanceType.INSPECTION,
                final_start,
                final_start + timedelta(days=1),
            )
            asset.status = Asset.Status.RETIRED
        else:
            asset.status = Asset.Status.AVAILABLE
        asset.save(update_fields=['status'])

    def _create_past_history(self, asset, *, until):
        """Create closed loans and maintenance that all end before ``until``."""
        cursor = self.history_start
        while True:
            start = cursor + timedelta(days=self.rng.randint(3, 30))
            if self.rng.random() < 0.12:
                end = start + timedelta(days=self.rng.randint(1, 4))
                if end >= until:
                    break
                self._maintenance(asset, self.rng.choice(ROUTINE_MAINTENANCE), start, end)
            else:
                expected = start + timedelta(days=self.rng.randint(7, 21))
                returned = expected + timedelta(days=self.rng.randint(-4, 3))
                returned = max(returned, start)
                damaged = self.rng.random() < 0.015
                repair_end = returned + timedelta(days=self.rng.randint(2, 8))
                end = repair_end if damaged else returned
                if end >= until:
                    break
                self._loan(
                    asset,
                    start,
                    expected,
                    returned=returned,
                    condition=(
                        Loan.ReturnCondition.DAMAGED if damaged
                        else Loan.ReturnCondition.INTACT
                    ),
                )
                if damaged:
                    self._maintenance(
                        asset,
                        MaintenanceRecord.MaintenanceType.REPAIR,
                        returned,
                        repair_end,
                        priority=MaintenanceRecord.Priority.HIGH,
                    )
            cursor = end

    # Record helpers

    def _loan(self, asset, checkout, expected, *, returned=None, condition=None):
        self.counts.loans += 1
        return Loan.objects.create(
            asset=asset,
            borrower=self.rng.choice(self.borrowers),
            checkout_date=checkout,
            expected_return_date=expected,
            actual_return_date=returned,
            return_condition=condition,
        )

    def _maintenance(self, asset, maintenance_type, start, end, *, priority=None):
        self.counts.maintenance_records += 1
        return MaintenanceRecord.objects.create(
            asset=asset,
            technician=self.technician,
            maintenance_type=maintenance_type,
            priority=priority or self.rng.choice((
                MaintenanceRecord.Priority.LOW,
                MaintenanceRecord.Priority.MEDIUM,
            )),
            start_date=start,
            end_date=end,
        )

    def _create_damage_flags(self):
        """Give four borrowers damage history at each warning level.

        Each flag records an incident on a loan the borrower really returned,
        preferring loans returned damaged. The borrower who reaches three
        unresolved flags (ineligible) has no open loan, because checkout
        refuses ineligible borrowers.
        """
        open_borrower_ids = set(
            Loan.objects.filter(actual_return_date__isnull=True)
            .values_list('borrower_id', flat=True)
        )
        returned_by_borrower = {}
        for loan in (
            Loan.objects.filter(actual_return_date__isnull=False)
            .select_related('asset', 'borrower')
            .order_by('loan_id')
        ):
            returned_by_borrower.setdefault(loan.borrower_id, []).append(loan)
        for loans in returned_by_borrower.values():
            loans.sort(key=lambda loan: loan.return_condition != Loan.ReturnCondition.DAMAGED)

        used_borrower_ids = set()
        for statuses in (
            ('unresolved', 'unresolved', 'unresolved'),  # ineligible
            ('unresolved', 'unresolved'),  # final warning
            ('unresolved',),  # first warning
            ('resolved',),  # no warning
        ):
            ineligible = len(statuses) == 3
            borrower_loans = next(
                loans
                for borrower_id, loans in sorted(returned_by_borrower.items())
                if borrower_id not in used_borrower_ids
                and len(loans) >= len(statuses)
                and not (ineligible and borrower_id in open_borrower_ids)
            )
            used_borrower_ids.add(borrower_loans[0].borrower_id)
            for loan, status in zip(borrower_loans, statuses, strict=False):
                self._damage_flag(loan, status)

    def _damage_flag(self, loan, status):
        reviewed_at = self._aware(loan.actual_return_date)
        resolved = status == DamageFlag.Status.RESOLVED
        DamageFlag.objects.create(
            borrower=loan.borrower,
            asset=loan.asset,
            incident_date=loan.actual_return_date,
            reason=self.rng.choice(DAMAGE_REASONS),
            notes='Demo record.',
            status=status,
            reviewed_by=self.technician,
            reviewed_at=reviewed_at,
            resolved_by=self.technician if resolved else None,
            resolved_at=reviewed_at + timedelta(days=3) if resolved else None,
            resolution_reason=(
                'Borrower paid for the replacement part.' if resolved else ''
            ),
        )
        self.counts.damage_flags += 1

    @staticmethod
    def _aware(day: date):
        return timezone.make_aware(datetime.combine(day, time(14, 0)))
