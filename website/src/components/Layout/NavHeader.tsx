import { TopNavigation } from "@cloudscape-design/components";
import { TopNavigationProps } from "@cloudscape-design/components/top-navigation/1.0-beta";
import {
  applyDensity,
  applyMode,
  Density,
  Mode,
} from "@cloudscape-design/global-styles";
import { signOut } from "aws-amplify/auth";
import React, { useContext, useState } from "react";
import { APP_NAME } from "../../constants";
import { RuntimeConfigContext } from "../Auth";

/**
 * Defines the Navigation Header
 */
const NavHeader: React.FC = () => {
  const [theme, setTheme] = useState("theme.light");
  const [density, setDensity] = useState("density.comfortable");
  const { runtimeContext } = useContext(RuntimeConfigContext);

  const utilities: TopNavigationProps.Utility[] = [
    {
      type: "menu-dropdown",
      iconName: "settings",
      ariaLabel: "Settings",
      title: "Settings",
      items: [
        {
          id: "theme",
          text: "Theme",
          items: [
            {
              id: "theme.light",
              text: "Light",
              disabled: theme === "theme.light",
              disabledReason: "currently selected",
            },
            {
              id: "theme.dark",
              text: "Dark",
              disabled: theme === "theme.dark",
              disabledReason: "currently selected",
            },
          ],
        },
        {
          id: "density",
          text: "Density",
          items: [
            {
              id: "density.comfortable",
              text: "Comfortable",
              disabled: density === "density.comfortable",
              disabledReason: "currently selected",
            },
            {
              id: "density.compact",
              text: "Compact",
              disabled: density === "density.compact",
              disabledReason: "currently selected",
            },
          ],
        },
      ],
      onItemClick: (e) => {
        switch (e.detail.id) {
          case "theme.light":
            applyMode(Mode.Light);
            setTheme("theme.light");
            break;
          case "theme.dark":
            applyMode(Mode.Dark);
            setTheme("theme.dark");
            break;
          case "density.comfortable":
            applyDensity(Density.Comfortable);
            setDensity("density.comfortable");
            break;
          case "density.compact":
            applyDensity(Density.Compact);
            setDensity("density.compact");
            break;
          default:
            break;
        }
      },
    },
  ];

  runtimeContext.user &&
    utilities.push({
      type: "menu-dropdown",
      text: runtimeContext?.user?.username,
      description: runtimeContext?.user?.attributes?.email,
      iconName: "user-profile",
      items: [{ id: "signout", text: "Sign out" }],
      onItemClick: async () => {
        await signOut();
      },
    });

  return (
    <TopNavigation
      key={"header"}
      utilities={utilities}
      i18nStrings={{
        overflowMenuTitleText: "Header",
        overflowMenuTriggerText: "Header",
      }}
      identity={{
        title: APP_NAME,
        href: "/",
        logo: {
          src: "/optimus.gif",
        },
      }}
    />
  );
};

export default NavHeader;
