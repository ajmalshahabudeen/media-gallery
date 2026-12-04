"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { authClient } from "@/auth-client";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import {
  LayoutDashboard,
  User,
  Settings as SettingsIcon,
  LogOut,
  Image as ImageIcon,
  Users,
  ScrollText,
  Star,
  Bookmark,
  Clapperboard,
  Maximize2,
  Minimize2,
  ShieldAlert,
} from "lucide-react";
import {
  SidebarProvider,
  Sidebar,
  SidebarHeader,
  SidebarContent,
  SidebarFooter,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  SidebarTrigger,
  SidebarInset,
} from "@/components/ui/sidebar";

import { PwaInstallPrompt } from "@/components/PwaInstallPrompt";
import { ModeToggle } from "@/components/mode-toggle";
import { ThumbnailProgress } from "@/components/preview/ThumbnailProgress";
import { useMediaStore } from "@/store/useMediaStore";
import { cn } from "@/lib/utils";

export function DashboardLayoutClient({
  children,
  defaultOpen,
}: {
  children: React.ReactNode;
  defaultOpen: boolean;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { data: session, isPending } = authClient.useSession();
  const reelsChromeVisible = useMediaStore((s) => s.reelsChromeVisible);
  const setReelsChromeVisible = useMediaStore((s) => s.setReelsChromeVisible);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const handleSignOut = async () => {
    useMediaStore.getState().resetState();
    await authClient.signOut();
    router.push("/sign-in");
    router.refresh();
  };

  const isAdmin = session?.user && (session.user as { role?: string }).role === "admin";
  const isReels = pathname === "/dashboard/reels";
  const hideTopChrome = isReels && !reelsChromeVisible;

  // Always restore dashboard header when leaving Reels
  useEffect(() => {
    if (!isReels) {
      setReelsChromeVisible(true);
    }
  }, [isReels, setReelsChromeVisible]);

  // Track browser fullscreen state
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
    };
    document.addEventListener("fullscreenchange", onFsChange);
    onFsChange();
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  const toggleFullscreen = useCallback(async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Fullscreen may be blocked by browser policy
    }
  }, []);

  const navItems = [
    {
      name: "Gallery",
      href: "/dashboard",
      icon: LayoutDashboard,
      active: pathname === "/dashboard",
    },
    {
      name: "Reels",
      href: "/dashboard/reels",
      icon: Clapperboard,
      active: isReels,
    },
    {
      name: "Favorites",
      href: "/dashboard/favorites",
      icon: Star,
      active: pathname === "/dashboard/favorites",
    },
    {
      name: "Saved",
      href: "/dashboard/saved",
      icon: Bookmark,
      active: pathname === "/dashboard/saved",
    },
    ...(isAdmin
      ? [
          {
            name: "Users",
            href: "/dashboard/users",
            icon: Users,
            active: pathname === "/dashboard/users",
          },
          {
            name: "System Logs",
            href: "/dashboard/logs",
            icon: ScrollText,
            active: pathname === "/dashboard/logs",
          },
          {
            name: "Adult Control",
            href: "/dashboard/adult-control",
            icon: ShieldAlert,
            active: pathname === "/dashboard/adult-control",
          },
        ]
      : []),
    {
      name: "Profile",
      href: "/dashboard/profile",
      icon: User,
      active: pathname === "/dashboard/profile",
    },
    {
      name: "Settings",
      href: "/dashboard/settings",
      icon: SettingsIcon,
      active: pathname === "/dashboard/settings",
    },
  ];

  const getInitials = (name?: string | null) => {
    if (!name) return "U";
    return name
      .split(" ")
      .map((part) => part[0])
      .join("")
      .toUpperCase()
      .slice(0, 2);
  };

  return (
    <SidebarProvider defaultOpen={defaultOpen}>
      <div className="flex min-h-screen w-full bg-background text-foreground">
        {/* Modern Sidebar using @components/ui/sidebar.tsx */}
        <Sidebar variant="sidebar" collapsible="icon">
          <SidebarHeader className="p-4 border-b border-sidebar-border">
            <div className="flex items-center gap-3">
              <div className="rounded-lg bg-primary p-2 text-primary-foreground shrink-0 shadow-sm">
                <ImageIcon className="size-5" />
              </div>
              <div className="flex flex-col truncate group-data-[collapsible=icon]:hidden">
                <h2 className="font-bold text-base leading-tight truncate">Media Gallery</h2>
                <span className="text-xs text-muted-foreground truncate">Next.js + Docker</span>
              </div>
            </div>
          </SidebarHeader>

          <SidebarContent className="p-2">
            <SidebarMenu>
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <SidebarMenuItem key={item.href}>
                    <SidebarMenuButton
                      isActive={item.active}
                      tooltip={item.name}
                      render={
                        <Link href={item.href} className="flex items-center gap-3 w-full">
                          <Icon className="size-4 shrink-0" />
                          <span className="font-medium">{item.name}</span>
                        </Link>
                      }
                    />
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarContent>

          <SidebarFooter className="p-4 border-t border-sidebar-border flex flex-col gap-3">
            {!isPending && session?.user && (
              <div className="flex items-center gap-3 group-data-[collapsible=icon]:justify-center">
                <Avatar className="size-9 shrink-0 border border-border">
                  <AvatarImage src={session.user.image || ""} alt={session.user.name || "User"} />
                  <AvatarFallback className="text-xs font-bold">{getInitials(session.user.name)}</AvatarFallback>
                </Avatar>
                <div className="flex flex-col truncate text-left group-data-[collapsible=icon]:hidden">
                  <span className="text-sm font-semibold truncate leading-tight">
                    {session.user.name || "User"}
                  </span>
                  <span className="text-xs text-muted-foreground truncate">
                    {session.user.email}
                  </span>
                </div>
              </div>
            )}

            <Button
              variant="destructive"
              size="sm"
              onClick={handleSignOut}
              className="w-full justify-start gap-2 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0"
              title="Sign Out"
            >
              <LogOut className="size-4 shrink-0" />
              <span className="group-data-[collapsible=icon]:hidden">Sign Out</span>
            </Button>
          </SidebarFooter>
        </Sidebar>

        {/* Main Content Area */}
        <SidebarInset className="flex flex-1 flex-col h-screen overflow-hidden">
          {/* Top Bar — auto-hides on Reels scroll (same logic as All/Favorites) */}
          <header
            className={cn(
              "z-30 border-b bg-card/95 backdrop-blur-md px-4 flex items-center justify-between shadow-xs transition-all duration-300 ease-out overflow-hidden",
              hideTopChrome
                ? "max-h-0 py-0 opacity-0 border-transparent pointer-events-none shrink"
                : "max-h-16 py-2.5 opacity-100 shrink-0"
            )}
          >
            <div className="flex items-center gap-3 min-w-0">
              <SidebarTrigger className="hover:bg-muted" />
              <div className="flex items-center gap-2 md:hidden">
                <ImageIcon className="size-5 text-primary" />
                <span className="font-bold text-sm">Media Gallery</span>
              </div>
            </div>

            {/* Thumbnail Generation Progress */}
            <ThumbnailProgress />

            <div className="flex items-center gap-2 sm:gap-3">
              <PwaInstallPrompt />
              <ModeToggle />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => void toggleFullscreen()}
                className="size-8 shrink-0"
                title={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
                aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
              >
                {isFullscreen ? (
                  <Minimize2 className="size-4" />
                ) : (
                  <Maximize2 className="size-4" />
                )}
              </Button>
              <span className="text-xs text-muted-foreground font-mono hidden sm:inline">
                Port 38479
              </span>
            </div>
          </header>

          <main
            className={
              isReels
                ? "flex-1 overflow-hidden p-0 min-h-0"
                : "flex-1 overflow-y-auto p-4 md:p-8"
            }
          >
            {children}
          </main>
        </SidebarInset>
      </div>
    </SidebarProvider>
  );
}

export default DashboardLayoutClient;
