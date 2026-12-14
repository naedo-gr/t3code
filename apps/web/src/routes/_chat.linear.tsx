import { createFileRoute } from "@tanstack/react-router";

import { LinearCyclePage } from "../components/linear/LinearCyclePage";

export const Route = createFileRoute("/_chat/linear")({
  component: LinearCyclePage,
});
