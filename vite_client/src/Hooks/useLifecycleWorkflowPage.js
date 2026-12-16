import { useEffect, useMemo, useState } from 'react';

export default function useLifecycleWorkflowPage({ view, searchTerm, status, department, location }) {
    const [search, setSearch] = useState(searchTerm);
    const key = JSON.stringify([view, search, status, department, location]);
    const [selection, setSelection] = useState({ key, page: 1 });
    const page = selection.key === key ? selection.page : 1;

    useEffect(() => {
        const timer = setTimeout(() => setSearch(searchTerm.trim()), 250);
        return () => clearTimeout(timer);
    }, [searchTerm]);

    const params = useMemo(() => ({
        view,
        page,
        ...(search ? { search } : {}),
        ...(status !== 'all' ? { status } : {}),
        ...(department !== 'all' ? { department } : {}),
        ...(location !== 'all' ? { location } : {}),
    }), [view, page, search, status, department, location]);

    return {
        params,
        page,
        setPage: (nextPage) => setSelection({ key, page: nextPage }),
    };
}
