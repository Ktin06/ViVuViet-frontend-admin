import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { API_BASE_URL } from "@/api/client/base";
import type { TripStatus } from "@/api/chuyen/api/types";
import { useCompanyStore } from "@/global-states/company-store";
import { makeDriver } from "@/test/fixtures/drivers";
import { makeEnvelope } from "@/test/fixtures/envelope";
import { makeRoute } from "@/test/fixtures/routes";
import { makeTrip } from "@/test/fixtures/trips";
import { makeVehicle } from "@/test/fixtures/vehicles";
import { server } from "@/test/msw/server";

import { useChuyenBoard } from "../use-chuyen-board";

const company = `${API_BASE_URL}/bus-companies/c1`;

type Call = { method: string; path: string; body: Record<string, unknown> };

const page = <T,>(content: T[]) => ({
  content,
  page: 0,
  size: 100,
  totalElements: content.length,
  totalPages: 1,
  first: true,
  last: true,
});

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("useChuyenBoard — đổi giờ kèm đổi xe trong một lần lưu (DR 11)", () => {
  let calls: Call[];

  /* Máy chủ giả: xe cũ (vehicle-1) bận vào giờ mới, xe mới (vehicle-2) rảnh. */
  function setup(status: TripStatus) {
    const trip = makeTrip({
      status,
      salesStatus: status === "DRAFT" ? "CLOSED" : "OPEN",
    });
    const record = async (request: Request) => {
      const { wsRequest } = (await request.json()) as {
        wsRequest: Record<string, unknown>;
      };
      calls.push({
        method: request.method,
        path: new URL(request.url).pathname.split("/c1/")[1],
        body: wsRequest,
      });
      return wsRequest;
    };
    server.use(
      http.get(`${company}/trips`, () =>
        HttpResponse.json(makeEnvelope([trip])),
      ),
      http.get(`${company}/routes`, () =>
        HttpResponse.json(makeEnvelope([makeRoute()])),
      ),
      http.get(`${company}/vehicles`, () =>
        HttpResponse.json(
          makeEnvelope({
            items: [makeVehicle(), makeVehicle({ id: "vehicle-2" })],
            summary: null,
          }),
        ),
      ),
      http.get(`${company}/drivers`, () =>
        HttpResponse.json(makeEnvelope(page([makeDriver()]))),
      ),
      http.get(`${company}/admins`, () =>
        HttpResponse.json(makeEnvelope({ page: page([]), summary: null })),
      ),
      http.patch(`${company}/trips/trip-1`, async ({ request }) => {
        const body = await record(request);
        return body.vehicleId === "vehicle-2"
          ? HttpResponse.json(makeEnvelope(trip))
          : HttpResponse.json(
              {
                code: 409,
                message: "Xe đang bị trùng lịch chạy với một chuyến khác",
                wsResponse: null,
              },
              { status: 409 },
            );
      }),
      http.put(`${company}/trips/trip-1/assignment`, async ({ request }) => {
        await record(request);
        return HttpResponse.json(makeEnvelope({ tripId: "trip-1" }));
      }),
      http.post(`${company}/trips/trip-1/publish`, () => {
        calls.push({ method: "POST", path: "trips/trip-1/publish", body: {} });
        return HttpResponse.json(makeEnvelope(trip));
      }),
    );
  }

  async function save(publish: boolean) {
    const { result } = renderHook(() => useChuyenBoard(), { wrapper });
    await waitFor(() => {
      expect(result.current.trips).toHaveLength(1);
      expect(result.current.tuyenOptions).toHaveLength(1);
      expect(result.current.xeOptions).toHaveLength(2);
      expect(result.current.taixeOptions).toHaveLength(1);
    });
    act(() =>
      result.current.handleSaveForm(
        { mode: "edit", trip: result.current.trips[0] },
        {
          tuyen: "route-1",
          ngay: "2026-01-15",
          gio: "14:00",
          xe: "vehicle-2",
          taixe: "driver-1",
        },
        publish,
      ),
    );
    await waitFor(() => expect(result.current.toast).not.toBeNull());
    return result;
  }

  beforeEach(() => {
    calls = [];
    useCompanyStore.setState({ companyId: "c1", hydrated: true });
  });

  afterEach(() => {
    useCompanyStore.setState({ companyId: null, hydrated: false });
  });

  it("chuyến nháp: gửi giờ mới cùng xe, tài xế mới trong một yêu cầu", async () => {
    setup("DRAFT");
    const result = await save(false);

    expect(result.current.toast?.type).toBe("success");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      method: "PATCH",
      path: "trips/trip-1",
      body: {
        departureAt: "2026-01-15T14:00:00+07:00",
        vehicleId: "vehicle-2",
        driverId: "driver-1",
      },
    });
    expect(result.current.trips[0]).toMatchObject({
      gio: "14:00",
      xeId: "vehicle-2",
      taixeId: "driver-1",
    });
  });

  it("chuyến nháp, lưu và công bố: chỉ công bố sau khi đã lưu xong", async () => {
    setup("DRAFT");
    const result = await save(true);

    expect(result.current.toast?.type).toBe("success");
    expect(calls.map((call) => call.method)).toEqual(["PATCH", "POST"]);
  });

  it("đối chứng: chuyến đã mở bán vẫn chỉ gửi yêu cầu phân công", async () => {
    setup("SCHEDULED");
    const result = await save(false);

    expect(result.current.toast?.type).toBe("success");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual({
      method: "PUT",
      path: "trips/trip-1/assignment",
      body: { vehicleId: "vehicle-2", driverId: "driver-1" },
    });
  });
});
