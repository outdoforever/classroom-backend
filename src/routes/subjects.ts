import express from 'express';
import { and, or, ilike, eq, sql, getTableColumns, desc, asc } from 'drizzle-orm';
import { db } from '../db/index.js';
import { subjects, departments, classes } from '../db/schema/index.js';
import { requireRole } from '../middleware/auth.js';

const router = express.Router();

router.get("/", async (req, res) => {
    try {
        const { search, department, sortField, sortOrder, page = 1, limit = 10 } = req.query;

        const currentPage = Math.max(1, Number(page) || 1);
        const limitPerPage = Math.max(1, Number(limit) || 10);

        const offset = (currentPage - 1) * limitPerPage;

        const filterConditions = [];

        if (search) {
            filterConditions.push(
                or(
                    ilike(subjects.name, `%${search}%`),
                    ilike(subjects.code, `%${search}%`)
                )
            );
        }

        if (department && department !== 'all') {
            filterConditions.push(
                or(
                    eq(departments.code, String(department)),
                    eq(departments.name, String(department))
                )
            );
        }

        const whereClause = filterConditions.length > 0 ? and(...filterConditions) : undefined;

        const countResult = await db
            .select({ count: sql<number>`cast(count(*) as int)` })
            .from(subjects)
            .leftJoin(departments, eq(subjects.departmentId, departments.id))
            .where(whereClause);

        const totalCount = countResult[0]?.count ?? 0;

        const orderByClause =
            sortField === 'name'
                ? sortOrder === 'asc' ? asc(subjects.name) : desc(subjects.name)
                : sortField === 'code'
                    ? sortOrder === 'asc' ? asc(subjects.code) : desc(subjects.code)
                    : sortOrder === 'asc' ? asc(subjects.createdAt) : desc(subjects.createdAt);

        const subjectsList = await db
            .select({
                ...getTableColumns(subjects),
                department: { ...getTableColumns(departments) }
            })
            .from(subjects)
            .leftJoin(departments, eq(subjects.departmentId, departments.id))
            .where(whereClause)
            .orderBy(orderByClause)
            .limit(limitPerPage)
            .offset(offset);

        res.status(200).json({
            data: subjectsList,
            pagination: {
                page: currentPage,
                limit: limitPerPage,
                total: totalCount,
                totalPages: Math.ceil(totalCount / limitPerPage),
            }
        });

    } catch (e) {
        console.error(`GET /subjects error ${e}`);
        res.status(500).json({ error: 'Failed to get subjects' });
    }
});

router.get("/:id", async (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isFinite(id)) return res.status(400).json({ error: 'Invalid subject ID' });

        const [subject] = await db
            .select({
                ...getTableColumns(subjects),
                department: { ...getTableColumns(departments) },
            })
            .from(subjects)
            .leftJoin(departments, eq(subjects.departmentId, departments.id))
            .where(eq(subjects.id, id));

        if (!subject) return res.status(404).json({ error: 'Subject not found' });

        const subjectClasses = await db.select().from(classes).where(eq(classes.subjectId, id));
        res.status(200).json({ data: { ...subject, classes: subjectClasses } });
    } catch (e) {
        console.error(`GET /subjects/:id error ${e}`);
        res.status(500).json({ error: 'Failed to get subject' });
    }
});

router.post("/", requireRole('admin', 'teacher'), async (req, res) => {
    try {
        const { name, code, description, departmentId, department } = req.body;
        let resolvedDepartmentId = Number(departmentId);

        if (!Number.isFinite(resolvedDepartmentId) && department) {
            const [dept] = await db
                .select()
                .from(departments)
                .where(or(eq(departments.name, String(department)), eq(departments.code, String(department))));
            if (dept) {
                resolvedDepartmentId = dept.id;
            } else {
                const autoCode = String(department)
                    .replace(/[^a-zA-Z0-9]/g, '')
                    .slice(0, 6)
                    .toUpperCase() || 'DEPT';
                const [newDept] = await db
                    .insert(departments)
                    .values({ name: String(department), code: `${autoCode}-${Date.now().toString().slice(-3)}` })
                    .returning();
                if (newDept) resolvedDepartmentId = newDept.id;
            }
        }

        if (!Number.isFinite(resolvedDepartmentId)) {
            return res.status(400).json({ error: 'Valid department or departmentId is required' });
        }

        const [created] = await db
            .insert(subjects)
            .values({
                name,
                code: String(code).toUpperCase(),
                description,
                departmentId: resolvedDepartmentId,
            })
            .returning();

        res.status(201).json({ data: created });
    } catch (e) {
        console.error(`POST /subjects error ${e}`);
        res.status(500).json({ error: 'Failed to create subject' });
    }
});

const updateSubject = async (req: express.Request, res: express.Response) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isFinite(id)) return res.status(400).json({ error: 'Invalid subject ID' });

        const { name, code, description, departmentId } = req.body;
        const [updated] = await db
            .update(subjects)
            .set({
                ...(name !== undefined ? { name } : {}),
                ...(code !== undefined ? { code: String(code).toUpperCase() } : {}),
                ...(description !== undefined ? { description } : {}),
                ...(departmentId !== undefined ? { departmentId: Number(departmentId) } : {}),
            })
            .where(eq(subjects.id, id))
            .returning();

        if (!updated) return res.status(404).json({ error: 'Subject not found' });
        res.status(200).json({ data: updated });
    } catch (e) {
        console.error(`UPDATE /subjects/:id error ${e}`);
        res.status(500).json({ error: 'Failed to update subject' });
    }
};

router.put("/:id", requireRole('admin', 'teacher'), updateSubject);
router.patch("/:id", requireRole('admin', 'teacher'), updateSubject);

router.delete("/:id", requireRole('admin'), async (req, res) => {
    try {
        const id = Number(req.params.id);
        if (!Number.isFinite(id)) return res.status(400).json({ error: 'Invalid subject ID' });

        const linkedClasses = await db
            .select({ count: sql<number>`cast(count(*) as int)` })
            .from(classes)
            .where(eq(classes.subjectId, id));

        if ((linkedClasses[0]?.count ?? 0) > 0) {
            return res.status(409).json({
                error: 'Cannot delete subject while classes are assigned to it. Delete or reassign those classes first.',
            });
        }

        const [deleted] = await db.delete(subjects).where(eq(subjects.id, id)).returning();
        if (!deleted) return res.status(404).json({ error: 'Subject not found' });

        res.status(200).json({ data: deleted });
    } catch (e) {
        console.error(`DELETE /subjects/:id error ${e}`);
        res.status(500).json({ error: 'Failed to delete subject' });
    }
});

export default router;
