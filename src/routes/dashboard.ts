import express from 'express';
import { desc, eq, sql } from 'drizzle-orm';
import { db } from '../db/index.js';
import { classes, departments, enrollments, subjects, user } from '../db/schema/index.js';

const router = express.Router();

router.get('/stats', async (_req, res) => {
    try {
        const [
            usersCountRes,
            deptsCountRes,
            subjectsCountRes,
            classesCountRes,
            enrollmentsCountRes,
            activeClassesRes,
            totalCapacityRes,
        ] = await Promise.all([
            db.select({ count: sql<number>`cast(count(*) as int)` }).from(user),
            db.select({ count: sql<number>`cast(count(*) as int)` }).from(departments),
            db.select({ count: sql<number>`cast(count(*) as int)` }).from(subjects),
            db.select({ count: sql<number>`cast(count(*) as int)` }).from(classes),
            db.select({ count: sql<number>`cast(count(*) as int)` }).from(enrollments),
            db.select({ count: sql<number>`cast(count(*) as int)` }).from(classes).where(eq(classes.status, 'active')),
            db.select({ total: sql<number>`cast(coalesce(sum(${classes.capacity}), 0) as int)` }).from(classes),
        ]);

        const totalUsers = usersCountRes[0]?.count ?? 0;
        const totalDepartments = deptsCountRes[0]?.count ?? 0;
        const totalSubjects = subjectsCountRes[0]?.count ?? 0;
        const totalClasses = classesCountRes[0]?.count ?? 0;
        const totalEnrollments = enrollmentsCountRes[0]?.count ?? 0;
        const activeClasses = activeClassesRes[0]?.count ?? 0;
        const totalCapacity = totalCapacityRes[0]?.total ?? 0;

        // 1. User distribution by role
        const userDistribution = await db
            .select({
                role: user.role,
                count: sql<number>`cast(count(*) as int)`,
            })
            .from(user)
            .groupBy(user.role);

        // 2. Classes by department
        const classesByDepartment = await db
            .select({
                department: departments.name,
                count: sql<number>`cast(count(${classes.id}) as int)`,
            })
            .from(departments)
            .leftJoin(subjects, eq(subjects.departmentId, departments.id))
            .leftJoin(classes, eq(classes.subjectId, subjects.id))
            .groupBy(departments.id, departments.name);

        // 3. Capacity status across classes
        const classCapacityRows = await db
            .select({
                id: classes.id,
                name: classes.name,
                capacity: classes.capacity,
                status: classes.status,
                enrolled: sql<number>`cast(count(${enrollments.id}) as int)`,
            })
            .from(classes)
            .leftJoin(enrollments, eq(enrollments.classId, classes.id))
            .groupBy(classes.id)
            .orderBy(desc(classes.createdAt))
            .limit(8);

        let fullClasses = 0;
        let nearFullClasses = 0;
        let availableClasses = 0;

        for (const c of classCapacityRows) {
            const ratio = c.capacity > 0 ? c.enrolled / c.capacity : 0;
            if (ratio >= 1) fullClasses++;
            else if (ratio >= 0.8) nearFullClasses++;
            else availableClasses++;
        }

        // 4. Enrollment trends by date
        const enrollmentTrends = await db
            .select({
                date: sql<string>`to_char(${enrollments.createdAt}, 'YYYY-MM-DD')`,
                count: sql<number>`cast(count(*) as int)`,
            })
            .from(enrollments)
            .groupBy(sql`to_char(${enrollments.createdAt}, 'YYYY-MM-DD')`)
            .orderBy(sql`to_char(${enrollments.createdAt}, 'YYYY-MM-DD')`);

        // 5. Recent activity feed
        const [recentClasses, recentUsers, recentEnrollments] = await Promise.all([
            db.select({ id: classes.id, name: classes.name, createdAt: classes.createdAt })
                .from(classes)
                .orderBy(desc(classes.createdAt))
                .limit(5),
            db.select({ id: user.id, name: user.name, role: user.role, createdAt: user.createdAt })
                .from(user)
                .orderBy(desc(user.createdAt))
                .limit(5),
            db.select({
                id: enrollments.id,
                createdAt: enrollments.createdAt,
                studentName: user.name,
                className: classes.name,
            })
                .from(enrollments)
                .innerJoin(user, eq(enrollments.studentId, user.id))
                .innerJoin(classes, eq(enrollments.classId, classes.id))
                .orderBy(desc(enrollments.createdAt))
                .limit(5),
        ]);

        const recentActivity = [
            ...recentClasses.map((c) => ({
                id: `class-${c.id}`,
                type: 'class' as const,
                title: `New class "${c.name}" created`,
                timestamp: c.createdAt,
            })),
            ...recentUsers.map((u) => ({
                id: `user-${u.id}`,
                type: 'user' as const,
                title: `${u.name} joined as ${u.role}`,
                timestamp: u.createdAt,
            })),
            ...recentEnrollments.map((e) => ({
                id: `enrollment-${e.id}`,
                type: 'enrollment' as const,
                title: `${e.studentName} enrolled in ${e.className}`,
                timestamp: e.createdAt,
            })),
        ]
            .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
            .slice(0, 10);

        res.status(200).json({
            data: {
                totals: {
                    users: totalUsers,
                    departments: totalDepartments,
                    subjects: totalSubjects,
                    classes: totalClasses,
                    enrollments: totalEnrollments,
                    activeClasses,
                    totalCapacity,
                    utilizationRate: totalCapacity > 0 ? Math.round((totalEnrollments / totalCapacity) * 100) : 0,
                },
                userDistribution,
                classesByDepartment,
                capacityStatus: {
                    summary: [
                        { name: 'Available', value: availableClasses },
                        { name: 'Near Full (80%+)', value: nearFullClasses },
                        { name: 'Full', value: fullClasses },
                    ],
                    classes: classCapacityRows,
                },
                enrollmentTrends,
                recentActivity,
            },
        });
    } catch (e) {
        console.error(`GET /dashboard/stats error ${e}`);
        res.status(500).json({ error: 'Failed to load dashboard stats' });
    }
});

export default router;
