import { useMemo } from "react";
import { Users } from "lucide-react";
import { enrollmentSummary } from "../lib/enrollment";
import type { PlannerData } from "../lib/types";
import { activePeriods } from "../lib/types";

/**
 * Estimated students per grade, column by column, under the schedule.
 *
 * Each cell is the sum of the course estimates meeting in that column. A figure
 * that differs from the grade's enrolled total is shown in red: it is a
 * planning signal, not a scheduling failure.
 */
export function EnrollmentSummary({ data }: { data: PlannerData }) {
  const summary = useMemo(() => enrollmentSummary(data), [data]);
  const periods = activePeriods(data);

  const biggest = Math.max(
    1,
    ...summary.columns.map((column) => column.total),
    ...summary.grades.map((grade) => summary.enrolled.get(grade) ?? 0),
  );

  return (
    <section className="enrol-panel" aria-label="Estimated students by grade and column">
      <div className="enrol-head">
        <h2>
          <Users size={14} /> Estimated students
        </h2>
        <p>
          Enter estimates by opening a class on the grid. Figures in red differ from the enrolled total for that
          grade in Planner settings.
        </p>
      </div>

      <div className="enrol-scroll">
        <table className="enrol-table">
          <thead>
            <tr>
              <th scope="col">Grade</th>
              {periods.map((period) => (
                <th key={period.id} scope="col">
                  {period.label.replace("Period ", "P")}
                </th>
              ))}
              <th scope="col" className="enrol-enrolled">
                Enrolled
              </th>
            </tr>
          </thead>
          <tbody>
            {summary.grades.map((grade) => {
              const enrolled = summary.enrolled.get(grade) ?? 0;
              return (
                <tr key={grade}>
                  <th scope="row">Grade {grade}</th>
                  {summary.columns.map((column) => {
                    const value = column.byGrade.get(grade) ?? 0;
                    const off = enrolled > 0 && value !== enrolled;
                    return (
                      <td
                        key={column.periodId}
                        className={off ? "is-off" : value > 0 ? "has-value" : ""}
                        title={
                          off
                            ? `${value} estimated vs ${enrolled} enrolled in Grade ${grade}`
                            : `${value} estimated in Grade ${grade}`
                        }
                      >
                        {value === 0 ? <span className="enrol-zero">·</span> : value}
                      </td>
                    );
                  })}
                  <td className="enrol-enrolled">
                    {enrolled === 0 ? <span className="enrol-zero">not set</span> : enrolled}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">All grades</th>
              {summary.columns.map((column) => (
                <td key={column.periodId}>{column.total === 0 ? <span className="enrol-zero">·</span> : column.total}</td>
              ))}
              <td className="enrol-enrolled">
                {summary.grades.reduce((sum, grade) => sum + (summary.enrolled.get(grade) ?? 0), 0)}
              </td>
            </tr>
            <tr className="enrol-bars">
              <th scope="row" aria-label="Relative column size" />
              {summary.columns.map((column) => (
                <td key={column.periodId}>
                  <span style={{ height: `${Math.round((column.total / biggest) * 100)}%` }} />
                </td>
              ))}
              <td />
            </tr>
          </tfoot>
        </table>
      </div>

      {summary.unplacedEstimate > 0 ? (
        <p className="enrol-note">
          {summary.unplacedEstimate} estimated students belong to classes not yet placed on the grid.
        </p>
      ) : null}
    </section>
  );
}
