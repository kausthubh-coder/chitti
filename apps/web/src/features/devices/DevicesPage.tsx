import { Devices } from "./Devices";

export function DevicesPage({ phone }: { phone: boolean }) {
  return (
    <div className="page">
      <div className="ph1" hidden={phone}>
        <h2>Devices</h2>
      </div>
      <Devices />
    </div>
  );
}
