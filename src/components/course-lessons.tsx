import { ChevronDown } from "lucide-react";
import { courseTitle, type ScheduleLesson } from "@/lib/contracts";
import styles from "./course-lessons.module.css";

export function CourseLessons({ lessons }: { lessons: ScheduleLesson[] }) {
  return (
    <ol role="list" aria-label="课次明细" className={styles.courseList}>
      {lessons.map((lesson, index) => (
        <li key={index}>
          <details className={styles.course}>
            <summary className={styles.summary}>
              <span className={styles.caption}>
                <span className={styles.ordinal}>第 {index + 1} 节</span>
                <span className={styles.title}>{courseTitle(lesson.title)}</span>
              </span>
              <ChevronDown size={17} aria-hidden="true" />
            </summary>
            <div className={styles.body}>
              <dl className={styles.focus}>
                <dt>本节重点</dt>
                <dd>{lesson.focus}</dd>
              </dl>
              <ol className={styles.exercises}>
                {lesson.exercises.map((exercise, position) => (
                  <li key={position}>
                    <div className={styles.exerciseHeading}>
                      <strong>{exercise.name}</strong>
                      {exercise.dose && <span className={styles.dose}>{exercise.dose}</span>}
                    </div>
                    {exercise.cue && <p>{exercise.cue}</p>}
                    {exercise.alternative && <p><strong>替换练习</strong> {exercise.alternative}</p>}
                  </li>
                ))}
              </ol>
            </div>
          </details>
        </li>
      ))}
    </ol>
  );
}
