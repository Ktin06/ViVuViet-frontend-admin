import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { API_BASE_URL } from "@/api/client/base";
import type { TripDetailAssignment } from "@/api/chuyen/api/types";
import { useCompanyStore } from "@/global-states/company-store";
import { makeEnvelope } from "@/test/fixtures/envelope";
import { makeAssignment, makeTrip } from "@/test/fixtures/trips";
import { server } from "@/test/msw/server";

import { mapTrip } from "../../_utils/map-trip";
import { useChuyenDetailDrawer } from "../use-chuyen-detail-drawer";

const DA_NHAN: TripDetailAssignment = {
  ...makeAssignment(),
  assignmentStatus: "ACCEPTED",
  acceptedAt: null,
  rejectionReason: null,
  assignedBy: null,
  assignedByName: null,
  plateNumber: "29B-12345",
  vehicleModel: "Ford Transit",
  passengerCapacity: 16,
  active: true,
};

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("useChuyenDetailDrawer — xe và tài xế hiển thị riêng (DR 10)", () => {
  const chuyen = mapTrip(makeTrip());

  async function openDrawer(assignment: object | null) {
    server.use(
      http.get(`${API_BASE_URL}/bus-companies/c1/trips/trip-1`, () =>
        HttpResponse.json(
          makeEnvelope({
            assignment,
            seats: null,
            passengers: [],
            history: [],
            actions: { canEdit: false, canAssign: true, canCancel: true },
          }),
        ),
      ),
    );
    const { result } = renderHook(() => useChuyenDetailDrawer(chuyen), {
      wrapper,
    });
    /* canAssign chỉ bật khi đã có dữ liệu chi tiết từ máy chủ. */
    await waitFor(() => expect(result.current.detail?.canAssign).toBe(true));
    return result.current.detail;
  }

  beforeEach(() => {
    useCompanyStore.setState({ companyId: "c1", hydrated: true });
  });

  afterEach(() => {
    useCompanyStore.setState({ companyId: null, hydrated: false });
  });

  it("tài xế từ chối: vẫn ghi biển số xe, chỉ tài xế để trống", async () => {
    /* Backend trả active = false khi thiếu một trong hai phần. */
    const detail = await openDrawer({
      ...DA_NHAN,
      driverId: null,
      driverName: null,
      driverPhone: null,
      assignmentStatus: null,
      active: false,
    });

    expect(detail).toMatchObject({
      vehiclePlate: "29B-12345",
      vehicleSub: "Ford Transit · 16 chỗ",
      driverName: null,
      hasAssignment: false,
    });
  });

  it("đối chứng: đủ xe và tài xế thì hiện cả hai", async () => {
    expect(await openDrawer(DA_NHAN)).toMatchObject({
      vehiclePlate: "29B-12345",
      driverName: "Nguyễn Văn Tài",
      hasAssignment: true,
    });
  });

  it("đối chứng: chưa phân công gì thì để trống cả hai", async () => {
    expect(await openDrawer(null)).toMatchObject({
      vehiclePlate: null,
      driverName: null,
      hasAssignment: false,
    });
  });
});
