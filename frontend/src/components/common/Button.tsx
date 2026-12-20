import type { ButtonHTMLAttributes, ReactNode } from "react";

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  children: ReactNode;
  variant?: "primary" | "secondary" | "danger" | "text";
}

export default function Button({
  children,
  variant = "primary",
  className = "",
  ...props
}: Props) {
  return <button className={`btn btn-${variant} ${className}`} {...props}>{children}</button>;
}
