import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { SelectedTab } from "../tabUtil";
import { useEffect } from "react";

const SELECTED_TAB_QUERY_KEY = ["selectedTabQuery"] as const;

export default function useSelectedTabQuery() {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryFn: () => chrome.storage.session.get<{ selectedTab?: SelectedTab }>("selectedTab"),
    queryKey: SELECTED_TAB_QUERY_KEY,
  });
  useEffect(() => {
    function handleChanged(
      changes: { [key: string]: chrome.storage.StorageChange },
      areaName: chrome.storage.AreaName,
    ) {
      if (areaName === "session" && "selectedTab" in changes)
        queryClient.invalidateQueries({ queryKey: SELECTED_TAB_QUERY_KEY });
    }
    chrome.storage.onChanged.addListener(handleChanged);
    return () => chrome.storage.onChanged.removeListener(handleChanged);
  }, [queryClient]);
  return { ...query, data: query.data?.selectedTab };
}
