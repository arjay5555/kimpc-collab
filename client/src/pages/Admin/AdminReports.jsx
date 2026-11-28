import React from "react";
import AdminSidebar from "../../components/AdminSidebar";
import AdminTopbar from "../../components/AdminTopbar";
import ReportsWorkspace from "../../components/ReportsWorkspace";
import { Link, useSearchParams } from "react-router-dom";
import AdminReportDetails from "./AdminReportDetails";

const reports = [
  ["overview", "Existing reports"], ["accounts", "Accounts"], ["machinery", "Machinery"],
  ["drivers", "Drivers"], ["income", "Income"], ["expenses", "Expenses"],
];

export default function AdminReports() {
  const [params] = useSearchParams();
  const report = reports.find(([id]) => id === params.get("report"))?.[0] || "overview";
  const tabs = (
    <nav className="wz-admin-report-tabs" aria-label="Admin reports">
      {reports.map(([id, label]) => (
        <Link key={id} to={id === "overview" ? "/admin/reports" : "?report=" + id}
          aria-current={report === id ? "page" : undefined}>{label}</Link>
      ))}
    </nav>
  );
  if (report !== "overview") return (
    <div className="wz-dashboard-container">
      <AdminSidebar />
      <main className="wz-content-wrapper">
        <AdminTopbar title={reports.find(([id]) => id === report)[1] + " Report"} />
        {tabs}
        <AdminReportDetails key={report} report={report} />
      </main>
    </div>
  );
  return (
    <ReportsWorkspace
      sidebar={<AdminSidebar />}
      topbar={<><AdminTopbar title="Reports" />{tabs}</>}
    />
  );
}
