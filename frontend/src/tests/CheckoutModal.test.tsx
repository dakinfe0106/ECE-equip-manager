/**
 * @vitest-environment jsdom
 */

import {
    afterAll,
    afterEach,
    beforeAll,
    describe,
    expect,
    it,
    vi,
} from 'vitest'
import {
    cleanup,
    fireEvent,
    render,
    screen,
    waitFor,
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { MemoryRouter } from 'react-router'

import { apiBaseUrl } from '../api'
import CheckoutModal from '../features/lending/components/CheckoutModal'
import type { LoanRecord } from '../features/lending/types'
import LendingPage from '../pages/LendingPage'

const availableAsset = {
    asset_id: 104,
    asset_identifier: 'ECE-104',
    name: 'Network Tester',
    acquisition_date: null,
    status: 'Available' as const,
    equipment_type: {
        type_id: 1,
        name: 'Network Equipment',
        description: 'Network testing tools',
        category: {
            category_id: 1,
            name: 'Testing Equipment',
        },
        required_certifications: [],
    },
}

const unavailableAsset = {
    ...availableAsset,
    asset_id: 101,
    asset_identifier: 'ECE-101',
    name: 'ThinkPad T14',
    status: 'On_Loan' as const,
}

const borrower = {
    borrower_id: 5,
    first_name: 'Ada',
    last_name: 'Lovelace',
    unb_id: 'UNB-005',
}

const borrowerDetails = {
    ...borrower,
    negligent_damage_flag: false,
    unresolved_damage_flag_count: 0,
    damage_warning_level: 'no_warning',
    damage_eligible: true,
    certifications: [],
}

const createdLoan: LoanRecord = {
    loan_id: 20,
    asset_id: 104,
    asset_identifier: 'ECE-104',
    equipment_name: 'Network Tester',
    borrower_id: 5,
    borrower_unb_id: 'UNB-005',
    borrower_name: 'Ada Lovelace',
    checkout_date: '2026-11-16',
    expected_return_date: '2030-01-01',
    actual_return_date: null,
    return_condition: null,
    status: 'on_loan',
}

const server = setupServer(
    http.get(`${apiBaseUrl}/assets/`, () =>
        HttpResponse.json({
            count: 2,
            next: null,
            previous: null,
            results: [availableAsset, unavailableAsset],
        }),
    ),

    http.get(`${apiBaseUrl}/borrowers/`, () =>
        HttpResponse.json({
            count: 1,
            next: null,
            previous: null,
            results: [borrower],
        }),
    ),

    http.get(`${apiBaseUrl}/borrowers/5/`, () =>
        HttpResponse.json(borrowerDetails),
    ),

    http.get(`${apiBaseUrl}/loans/`, () =>
        HttpResponse.json([]),
    ),

    http.post(`${apiBaseUrl}/loans/`, () =>
        HttpResponse.json(createdLoan, { status: 201 }),
    ),
)

beforeAll(() => {
    server.listen({ onUnhandledRequest: 'error' })
})

afterEach(() => {
    cleanup()
    server.resetHandlers()
    vi.clearAllMocks()
})

afterAll(() => {
    server.close()
})

async function fillCheckoutForm() {
    const user = userEvent.setup()

    const assetSelect = await screen.findByLabelText('Asset *')
    await user.selectOptions(assetSelect, '104')

    await user.click(
        screen.getByRole('combobox', { name: 'Borrower *' }),
    )

    await user.click(
        await screen.findByRole('option', {
            name: /Ada Lovelace/,
        }),
    )

    await waitFor(() => {
        expect(screen.getByText('Eligible')).toBeTruthy()
    })

    fireEvent.change(
        screen.getByLabelText('Expected Return Date *'),
        {
            target: { value: '2030-01-01' },
        },
    )

    return user
}

describe('CheckoutModal integration', () => {
    it('uses the saved display name in borrower suggestions and selection', async () => {
        server.use(
            http.get(`${apiBaseUrl}/borrowers/`, () =>
                HttpResponse.json({
                    count: 1,
                    next: null,
                    previous: null,
                    results: [{
                        ...borrower,
                        display_name: 'Ada Byron Lovelace',
                    }],
                }),
            ),
        )

        render(
            <CheckoutModal
                onClose={vi.fn()}
                onSuccess={vi.fn()}
            />,
        )
        const user = userEvent.setup()
        const borrowerInput = screen.getByRole('combobox', {
            name: 'Borrower *',
        })
        await user.click(borrowerInput)
        await user.click(
            await screen.findByRole('option', {
                name: /Ada Byron Lovelace/,
            }),
        )

        expect((borrowerInput as HTMLInputElement).value).toBe(
            'Ada Byron Lovelace · UNB-005',
        )
    })

    it('shows only available assets in the dropdown', async () => {
        render(
            <CheckoutModal
                onClose={vi.fn()}
                onSuccess={vi.fn()}
            />,
        )

        expect(
            await screen.findByRole('option', {
                name: /ECE-104/,
            }),
        ).toBeTruthy()

        expect(
            screen.queryByRole('option', {
                name: /ECE-101/,
            }),
        ).toBeNull()
    })

    it('prefills the requested asset only when it is available', async () => {
        render(
            <CheckoutModal
                initialAssetId="104"
                onClose={vi.fn()}
                onSuccess={vi.fn()}
            />,
        )

        expect(await screen.findByLabelText('Asset *')).toHaveProperty(
            'value',
            '104',
        )
    })

    it('does not preselect an asset that is no longer available', async () => {
        render(
            <CheckoutModal
                initialAssetId="101"
                onClose={vi.fn()}
                onSuccess={vi.fn()}
            />,
        )

        expect(await screen.findByLabelText('Asset *')).toHaveProperty(
            'value',
            '',
        )
        expect(
            screen.getByText(
                'The selected asset is no longer available for checkout.',
            ),
        ).toBeTruthy()
    })

    it('shows an empty-state message when no assets are available', async () => {
        server.use(
            http.get(`${apiBaseUrl}/assets/`, () =>
                HttpResponse.json({
                    count: 1,
                    next: null,
                    previous: null,
                    results: [unavailableAsset],
                }),
            ),
        )

        render(
            <CheckoutModal
                onClose={vi.fn()}
                onSuccess={vi.fn()}
            />,
        )

        expect(
            await screen.findByText(
                'No equipment is currently available for checkout.',
            ),
        ).toBeTruthy()

        expect(
            screen.getByRole('button', {
                name: 'Confirm Checkout',
            }),
        ).toHaveProperty('disabled', true)
    })

    it('allows checkout when the selected equipment has no certification requirements', async () => {
        const onSuccess = vi.fn()
        let requestBody: unknown

        server.use(
            http.post(`${apiBaseUrl}/loans/`, async ({ request }) => {
                requestBody = await request.json()

                return HttpResponse.json(createdLoan, {
                    status: 201,
                })
            }),
        )

        render(
            <CheckoutModal
                onClose={vi.fn()}
                onSuccess={onSuccess}
            />,
        )

        const user = await fillCheckoutForm()

        expect(
            screen.getByText('No required certifications are recorded for this equipment type.'),
        ).toBeTruthy()
        expect(
            screen.getByRole('button', { name: 'Confirm Checkout' }),
        ).toHaveProperty('disabled', false)

        await user.click(
            screen.getByRole('button', {
                name: 'Confirm Checkout',
            }),
        )

        await waitFor(() => {
            expect(onSuccess).toHaveBeenCalledWith(createdLoan)
        })

        expect(requestBody).toEqual({
            asset_id: 104,
            borrower_id: 5,
            expected_return_date: '2030-01-01',
        })
    })

    it('shows missing names and disables checkout when some required certifications are unassigned', async () => {
        server.use(
            http.get(`${apiBaseUrl}/assets/`, () =>
                HttpResponse.json({
                    count: 1,
                    next: null,
                    previous: null,
                    results: [{
                        ...availableAsset,
                        equipment_type: {
                            ...availableAsset.equipment_type,
                            required_certifications: [
                                { certification_id: 1, name: 'WHMIS' },
                                { certification_id: 2, name: 'First Aid' },
                            ],
                        },
                    }],
                }),
            ),
            http.get(`${apiBaseUrl}/borrowers/5/`, () =>
                HttpResponse.json({
                    ...borrowerDetails,
                    certifications: [{ certification_id: 1, name: 'WHMIS' }],
                }),
            ),
        )

        render(
            <CheckoutModal
                onClose={vi.fn()}
                onSuccess={vi.fn()}
            />,
        )

        await fillCheckoutForm()

        expect(
            screen.getByText(/Missing required certifications: First Aid/),
        ).toBeTruthy()
        expect(
            screen.getByRole('button', { name: 'Confirm Checkout' }),
        ).toHaveProperty('disabled', true)
    })

    it('allows checkout when all multiple required certifications are assigned', async () => {
        server.use(
            http.get(`${apiBaseUrl}/assets/`, () =>
                HttpResponse.json({
                    count: 1,
                    next: null,
                    previous: null,
                    results: [{
                        ...availableAsset,
                        equipment_type: {
                            ...availableAsset.equipment_type,
                            required_certifications: [
                                { certification_id: 1, name: 'WHMIS' },
                                { certification_id: 2, name: 'First Aid' },
                            ],
                        },
                    }],
                }),
            ),
            http.get(`${apiBaseUrl}/borrowers/5/`, () =>
                HttpResponse.json({
                    ...borrowerDetails,
                    certifications: [
                        { certification_id: 1, name: 'WHMIS' },
                        { certification_id: 2, name: 'First Aid' },
                    ],
                }),
            ),
        )

        render(
            <CheckoutModal
                onClose={vi.fn()}
                onSuccess={vi.fn()}
            />,
        )

        await fillCheckoutForm()

        expect(
            screen.getByText('This borrower has all required certifications assigned.'),
        ).toBeTruthy()
        expect(
            screen.getByRole('button', { name: 'Confirm Checkout' }),
        ).toHaveProperty('disabled', false)
    })

    it('shows backend validation errors without reporting success', async () => {
        const onSuccess = vi.fn()

        server.use(
            http.post(`${apiBaseUrl}/loans/`, () =>
                HttpResponse.json(
                    {
                        borrower_id: [
                            'This borrower has overdue equipment.',
                        ],
                    },
                    { status: 400 },
                ),
            ),
        )

        render(
            <CheckoutModal
                onClose={vi.fn()}
                onSuccess={onSuccess}
            />,
        )

        const user = await fillCheckoutForm()

        await user.click(
            screen.getByRole('button', {
                name: 'Confirm Checkout',
            }),
        )

        expect(
            await screen.findByText(
                'This borrower has overdue equipment.',
            ),
        ).toBeTruthy()

        expect(onSuccess).not.toHaveBeenCalled()
    })


    it('refreshes the Lending table after a successful checkout', async () => {
        let checkoutCompleted = false
        let loanRequests = 0

        server.use(
            http.get(`${apiBaseUrl}/loans/`, () => {
                loanRequests += 1

                return HttpResponse.json(
                    checkoutCompleted ? [createdLoan] : [],
                )
            }),

            http.post(`${apiBaseUrl}/loans/`, () => {
                checkoutCompleted = true

                return HttpResponse.json(createdLoan, {
                    status: 201,
                })
            }),
        )

        render(
            <MemoryRouter initialEntries={['/loans']}>
                <LendingPage />
            </MemoryRouter>,
        )

        expect(
            await screen.findByText('No loans found.'),
        ).toBeTruthy()

        const user = userEvent.setup()

        await user.click(
            screen.getByRole('button', {
                name: /new loan/i,
            }),
        )

        expect(
            await screen.findByRole('dialog', {
                name: 'New Loan',
            }),
        ).toBeTruthy()

        await fillCheckoutForm()

        await user.click(
            screen.getByRole('button', {
                name: 'Confirm Checkout',
            }),
        )

        expect(
            await screen.findByText(
                'Network Tester was checked out to Ada Lovelace.',
            ),
        ).toBeTruthy()

        await waitFor(() => {
            expect(screen.getByText('Network Tester')).toBeTruthy()
            expect(loanRequests).toBeGreaterThanOrEqual(2)
        })

        expect(
            screen.queryByRole('dialog', {
                name: 'New Loan',
            }),
        ).toBeNull()
    })


    it('keeps previous borrower results visible but disabled while searching', async () => {
        const user = userEvent.setup()

        const nextBorrower = {
            ...borrower,
            borrower_id: 6,
            first_name: 'Juanita',
            last_name: 'Reyes',
            unb_id: 'UNB-006',
        }

        let releaseSearch!: () => void
        const delayedSearch = new Promise<void>((resolve) => {
            releaseSearch = resolve
        })

        let newSearchStarted = false

        server.use(
            http.get(`${apiBaseUrl}/borrowers/`, async ({ request }) => {
                const search = new URL(request.url).searchParams.get('search')

                if (search === 'Juan') {
                    newSearchStarted = true
                    await delayedSearch

                    return HttpResponse.json({
                        count: 1,
                        next: null,
                        previous: null,
                        results: [nextBorrower],
                    })
                }

                return HttpResponse.json({
                    count: 1,
                    next: null,
                    previous: null,
                    results: [borrower],
                })
            }),
        )

        render(
            <CheckoutModal
                onClose={vi.fn()}
                onSuccess={vi.fn()}
            />,
        )

        const searchInput = screen.getByRole('combobox', {
            name: 'Borrower *',
        })

        await user.click(searchInput)

        const oldResult = await screen.findByRole('option', {
            name: /Ada Lovelace/,
        })

        await user.type(searchInput, 'Juan')

        // Previous results remain visible but cannot be selected.
        expect(oldResult).toHaveProperty('disabled', true)

        // Loading should not push existing results downward.
        expect(screen.queryByText('Searching borrowers...')).toBeNull()

        // Wait for the debounced API request to begin.
        await waitFor(() => {
            expect(newSearchStarted).toBe(true)
        })

        // The previous result stays disabled while the server responds.
        expect(oldResult).toHaveProperty('disabled', true)

        releaseSearch()

        // Only the new matching result should remain.
        expect(
            await screen.findByRole('option', {
                name: /Juanita Reyes/,
            }),
        ).toBeTruthy()

        expect(
            screen.queryByRole('option', {
                name: /Ada Lovelace/,
            }),
        ).toBeNull()
    })

    it('warns and blocks checkout when a borrower has overdue equipment', async () => {
        server.use(
            http.get(`${apiBaseUrl}/loans/`, () =>
                HttpResponse.json([
                    {
                        ...createdLoan,
                        loan_id: 99,
                        status: 'overdue',
                        expected_return_date: '2026-11-01',
                    },
                ]),
            ),
        )

        const onSuccess = vi.fn()

        render(
            <CheckoutModal
                onClose={vi.fn()}
                onSuccess={onSuccess}
            />,
        )

        await fillCheckoutForm()

        expect(
            await screen.findByText(/Has overdue equipment/i),
        ).toBeTruthy()

        expect(
            screen.getByRole('button', {
                name: 'Confirm Checkout',
            }),
        ).toHaveProperty('disabled', true)

        expect(onSuccess).not.toHaveBeenCalled()
    })

    it('blocks checkout when overdue status cannot be verified', async () => {
        server.use(
            http.get(`${apiBaseUrl}/loans/`, () =>
                HttpResponse.json(
                    { detail: 'Server unavailable' },
                    { status: 500 },
                ),
            ),
        )

        const onSuccess = vi.fn()

        render(
            <CheckoutModal
                onClose={vi.fn()}
                onSuccess={onSuccess}
            />,
        )

        await fillCheckoutForm()

        expect(
            await screen.findByText(
                'Could not verify overdue borrowing status.',
            ),
        ).toBeTruthy()

        expect(
            screen.getByRole('button', {
                name: 'Confirm Checkout',
            }),
        ).toHaveProperty('disabled', true)

        expect(onSuccess).not.toHaveBeenCalled()
    })

    it('paginates loan records and navigates between pages', async () => {
        const loans = Array.from({ length: 15 }, (_, index) => ({
            ...createdLoan,
            loan_id: index + 1,
            asset_id: index + 1,
            asset_identifier: `ECE-${index + 1}`,
            equipment_name: `Equipment ${index + 1}`,
        }))

        server.use(
            http.get(`${apiBaseUrl}/loans/`, () =>
                HttpResponse.json(loans),
            ),
        )

        render(
            <MemoryRouter initialEntries={['/loans']}>
                <LendingPage />
            </MemoryRouter>,
        )

        expect(await screen.findByText('Equipment 1')).toBeTruthy()
        expect(screen.getByText('Equipment 10')).toBeTruthy()
        expect(screen.queryByText('Equipment 11')).toBeNull()

        expect(screen.getByText('Page 1 of 2')).toBeTruthy()

        const user = userEvent.setup()

        await user.click(
            screen.getByRole('button', { name: 'Next' }),
        )

        expect(screen.getByText('Equipment 11')).toBeTruthy()
        expect(screen.queryByText('Equipment 1')).toBeNull()
        expect(screen.getByText('Page 2 of 2')).toBeTruthy()

        await user.click(
            screen.getByRole('button', { name: 'Previous' }),
        )

        expect(screen.getByText('Equipment 1')).toBeTruthy()
        expect(screen.getByText('Page 1 of 2')).toBeTruthy()
    })

    it('resets pagination when searching for loans', async () => {
        const loans = Array.from({ length: 15 }, (_, index) => ({
            ...createdLoan,
            loan_id: index + 1,
            asset_id: index + 1,
            equipment_name: `Equipment ${index + 1}`,
        }))

        server.use(
            http.get(`${apiBaseUrl}/loans/`, ({ request }) => {
                const search = new URL(request.url).searchParams.get('search')

                const results = search
                    ? loans.filter((loan) =>
                        loan.equipment_name.toLowerCase().includes(search.toLowerCase()),
                    )
                    : loans

                return HttpResponse.json(results)
            }),
        )

        render(
            <MemoryRouter initialEntries={['/loans']}>
                <LendingPage />
            </MemoryRouter>,
        )

        expect(await screen.findByText('Page 1 of 2')).toBeTruthy()

        const user = userEvent.setup()

        await user.click(
            screen.getByRole('button', { name: 'Next' }),
        )

        expect(screen.getByText('Page 2 of 2')).toBeTruthy()

        const searchInput = screen.getByRole('searchbox')

        await user.type(searchInput, 'Equipment 3')

        await waitFor(() => {
            expect(screen.getByText('Equipment 3')).toBeTruthy()
            expect(screen.queryByText('Page 2 of 2')).toBeNull()
        })

        expect(screen.queryByText('Equipment 11')).toBeNull()
    })

    it('retries loading loans after an API failure', async () => {
        let requestCount = 0

        server.use(
            http.get(`${apiBaseUrl}/loans/`, () => {
                requestCount += 1

                if (requestCount === 1) {
                    return HttpResponse.json(
                        { detail: 'Server error' },
                        { status: 500 },
                    )
                }

                return HttpResponse.json([createdLoan])
            }),
        )

        render(
            <MemoryRouter initialEntries={['/loans']}>
                <LendingPage />
            </MemoryRouter>,
        )

        expect(
            await screen.findByText('Unable to load lending records'),
        ).toBeTruthy()

        const user = userEvent.setup()

        await user.click(
            screen.getByRole('button', { name: 'Retry' }),
        )

        expect(
            await screen.findByText('Network Tester'),
        ).toBeTruthy()

        expect(requestCount).toBe(2)

        expect(
            screen.queryByText('Unable to load lending records'),
        ).toBeNull()
    })


})
