import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import { setupServer } from 'msw/node';
import { csrfHandler, TEST_CSRF_TOKEN } from '../csrfHandler';
import { http, HttpResponse } from 'msw';
import { apiBaseUrl, fetchHealthCheck } from '../../api';
import {
    createAsset,
    fetchAssets,
    fetchCategories,
    fetchEquipmentTypes,
    updateAsset,
} from '../../features/assets/api';

const asset = {
    asset_id: 1,
    asset_identifier: 'SHOP-001',
    name: 'Cordless drill',
    serial_number: '',
    acquisition_date: '2024-03-15',
    status: 'Available' as const,
    equipment_type: {
        type_id: 1,
        name: 'Power tools',
        description: 'Portable power tools',
        category: {
            category_id: 1,
            name: 'Tools',
        },
    },
};

const category = { category_id: 1, name: 'Tools' };
const equipmentType = {
    type_id: 1,
    name: 'Power tools',
    description: 'Portable power tools',
    category_id: 1,
    category,
};

const server = setupServer(
    csrfHandler,
    http.get(`${apiBaseUrl}/health/`, () => {
        return HttpResponse.json({ status: 'ok' }, { status: 200 });
    }),
    http.get(`${apiBaseUrl}/assets/`, () => {
        return HttpResponse.json({ count: 1, next: null, previous: null, results: [asset] }, { status: 200 });
    }),
    http.get(`${apiBaseUrl}/categories/`, () => HttpResponse.json([category])),
    http.get(`${apiBaseUrl}/equipment-types/`, () => HttpResponse.json([equipmentType])),
    http.post(`${apiBaseUrl}/assets/`, () => HttpResponse.json(asset, { status: 201 })),
    http.patch(`${apiBaseUrl}/assets/:assetId/`, async ({ request }) => {
        const updates = await request.json() as Partial<typeof asset>;
        return HttpResponse.json({ ...asset, ...updates }, { status: 200 });
    }),
);

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

describe('Health check API client with mocked HTTP', () => {
    it('returns the health response', async () => {
        const data = await fetchHealthCheck();
        expect(data.status).toBe('ok');
    });

    it('rejects an unsuccessful health response', async () => {
        server.use(http.get(`${apiBaseUrl}/health/`, () => new HttpResponse(null, { status: 503 })));
        await expect(fetchHealthCheck()).rejects.toThrow('Health check failed (503)');
    });

    it('loads the first page of assets and returns category and type details', async () => {
        const data = await fetchAssets();

        expect(data).toEqual({ count: 1, next: null, previous: null, results: [asset] });
    });

    it('searches assets by text and requests the selected page', async () => {
        let requestedUrl = '';
        server.use(http.get(`${apiBaseUrl}/assets/`, ({ request }) => {
            requestedUrl = request.url;
            return HttpResponse.json({ count: 1, next: null, previous: null, results: [asset] });
        }));

        const data = await fetchAssets(2, ' EMS-00 ');

        expect(new URL(requestedUrl).searchParams.get('page')).toBe('2');
        expect(new URL(requestedUrl).searchParams.get('search')).toBe('EMS-00');
        expect(data.results).toEqual([asset]);
    });

    it('sends category and equipment type filters with the asset query', async () => {
        let requestedUrl = '';
        server.use(http.get(`${apiBaseUrl}/assets/`, ({ request }) => {
            requestedUrl = request.url;
            return HttpResponse.json({ count: 1, next: null, previous: null, results: [asset] });
        }));

        await fetchAssets(1, 'drill', { categoryId: 4, equipmentTypeId: 9 });

        const params = new URL(requestedUrl).searchParams;
        expect(params.get('search')).toBe('drill');
        expect(params.get('category_id')).toBe('4');
        expect(params.get('equipment_type_id')).toBe('9');
    });

    it('reports authorization failures from the backend', async () => {
        server.use(http.get(`${apiBaseUrl}/assets/`, () => new HttpResponse(null, { status: 403 })));

        await expect(fetchAssets()).rejects.toMatchObject({ status: 403 });
    });

    it('updates permitted asset fields without sending an editable Asset ID', async () => {
        let requestBody: Record<string, unknown> = {};
        server.use(http.patch(`${apiBaseUrl}/assets/:assetId/`, async ({ request }) => {
            requestBody = await request.json() as Record<string, unknown>;
            return HttpResponse.json({ ...asset, ...requestBody });
        }));

        const updatedAsset = await updateAsset(1, {
            name: 'Updated drill',
            serial_number: 'DW-20V-0042',
            acquisition_date: '2024-04-02',
        });

        expect(updatedAsset.name).toBe('Updated drill');
        expect(updatedAsset.serial_number).toBe('DW-20V-0042');
        expect(requestBody).toEqual({
            name: 'Updated drill',
            serial_number: 'DW-20V-0042',
            acquisition_date: '2024-04-02',
        });
        expect(requestBody).not.toHaveProperty('asset_identifier');
    });

    it('loads category and equipment type choices from the API', async () => {
        const categories = await fetchCategories();
        const types = await fetchEquipmentTypes(category.category_id);

        expect(categories).toEqual([category]);
        expect(types).toEqual([equipmentType]);
    });

    it('creates an asset without sending an Asset ID', async () => {
        let requestBody: Record<string, unknown> = {};
        let csrfHeader: string | null = null;
        server.use(http.post(`${apiBaseUrl}/assets/`, async ({ request }) => {
            requestBody = await request.json() as Record<string, unknown>;
            csrfHeader = request.headers.get('X-CSRFToken');
            return HttpResponse.json(asset, { status: 201 });
        }));

        const createdAsset = await createAsset({
            name: 'Cordless drill',
            serial_number: 'DW-20V-0001',
            equipment_type_id: 1,
            acquisition_date: '2024-03-15',
        });

        expect(createdAsset).toEqual(asset);
        expect(csrfHeader).toBe(TEST_CSRF_TOKEN);
        expect(requestBody).toEqual({
            name: 'Cordless drill',
            serial_number: 'DW-20V-0001',
            equipment_type_id: 1,
            acquisition_date: '2024-03-15',
        });
        expect(requestBody).not.toHaveProperty('asset_identifier');
    });

    it('returns backend validation details for a failed asset creation', async () => {
        server.use(http.post(`${apiBaseUrl}/assets/`, () =>
            HttpResponse.json({ equipment_type_id: ['Invalid pk "99" - object does not exist.'] }, { status: 400 }),
        ));

        await expect(createAsset({
            name: 'Cordless drill',
            serial_number: '',
            equipment_type_id: 1,
            acquisition_date: null,
        })).rejects.toMatchObject({
            status: 400,
            message: 'Invalid pk "99" - object does not exist.',
        });
    });
});
