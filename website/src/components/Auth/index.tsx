import {
  Authenticator,
  Theme,
  ThemeProvider,
  useTheme,
} from "@aws-amplify/ui-react";
import "@aws-amplify/ui-react/styles.css";
import { Amplify } from "aws-amplify";
import {
  fetchAuthSession,
  fetchUserAttributes,
  getCurrentUser,
} from "aws-amplify/auth";
import { Hub } from "aws-amplify/utils";
import React, {
  createContext,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import "./styles.css"; // Import our custom styles

export const RuntimeConfigContext = createContext<any>({});

export const API_NAME = "EBOSPrototypeAPI";

export const getJwtToken = async () => {
  try {
    const session = await fetchAuthSession();
    return session.tokens?.idToken?.toString();
  } catch (error) {
    console.error("[Error] unable to obtain a JWT token:", error);
  }

  return null;
};

export interface RuntimeContext {
  region?: string;
  userPoolId?: string;
  userPoolWebClientId?: string;
  user?: any;
}

const Auth: React.FC<any> = ({ children }) => {
  const [runtimeContext, setRuntimeContext] = useState<RuntimeContext>();
  const [isAuthenticated, setIsAuthenticated] = useState<boolean | null>(null);
  const [isBypassAuth, setIsBypassAuth] = useState<boolean>(false);
  const { tokens } = useTheme();

  // Use a minimal theme and rely on CSS for styling to avoid TypeScript errors
  const theme: Theme = useMemo(
    () => ({
      name: "CloudscapeAuthTheme",
      tokens: {
        colors: {
          brand: {
            primary: {
              80: { value: "#0972d3" }, // Primary blue
              90: { value: "#033160" }, // Darker blue
              100: { value: "#0972d3" }, // Primary blue (for focus state)
            },
          },
        },
      },
    }),
    [tokens]
  );

  useEffect(() => {
    const userPoolId = import.meta.env.VITE_APP_USER_POOL_ID;
    const userPoolClientId = import.meta.env.VITE_APP_USER_POOL_CLIENT_ID;
    const identityPoolId = import.meta.env.VITE_APP_IDENTITY_POOL_ID;
    const region = import.meta.env.VITE_APP_REGION;
    const apiEndpoint = import.meta.env.VITE_APP_API_ENDPOINT;

    // Validate required configuration
    const isValidConfig =
      userPoolId &&
      userPoolClientId &&
      !userPoolId.includes("Token[") &&
      !userPoolClientId.includes("Token[");

    if (isValidConfig) {
      console.log("[INFO] Configuring Amplify with valid user pool settings");
      Amplify.configure({
        Auth: {
          Cognito: {
            userPoolId,
            userPoolClientId,
            identityPoolId: identityPoolId || undefined,
          },
        },
        API: {
          REST: {
            [API_NAME]: {
              endpoint: apiEndpoint || "",
              region: region || "us-west-2",
            },
          },
        },
      });
    } else {
      console.warn(
        "[WARN] Invalid or missing user pool configuration. Auth will be bypassed or fail."
      );
      console.warn("User Pool ID:", userPoolId);
      console.warn("User Pool Client ID:", userPoolClientId);
    }

    checkAuthState();
  }, []);

  useEffect(() => {
    const listener = Hub.listen("auth", ({ payload }) => {
      switch (payload.event) {
        case "signedIn":
          console.log("[NOTIFY] User has been signedIn successfully.");
          checkAuthState();
          break;
        case "signedOut":
          console.log("[NOTIFY] User has been signedOut successfully.");
          setIsAuthenticated(false);
          setRuntimeContext((prevContext) => ({
            ...prevContext,
            user: undefined,
          }));
          break;
      }
    });

    return () => listener();
  }, []);

  const checkAuthState = async () => {
    const userPoolId = import.meta.env.VITE_APP_USER_POOL_ID;
    const userPoolClientId = import.meta.env.VITE_APP_USER_POOL_CLIENT_ID;
    const region = import.meta.env.VITE_APP_REGION ?? "us-west-2";

    // Check if auth bypass is enabled
    if (import.meta.env.VITE_APP_BYPASS_AUTH === "true") {
      console.log("[INFO] Authentication bypassed via VITE_APP_BYPASS_AUTH");
      setIsAuthenticated(true);
      setIsBypassAuth(true);
      setRuntimeContext({
        region,
        userPoolId: userPoolId || "bypass-pool",
        userPoolWebClientId: userPoolClientId || "bypass-client",
        user: {
          username: "bypass-user",
          attributes: {},
          groups: [],
        },
      });
      return;
    }

    // Check if we have valid configuration
    const isValidConfig =
      userPoolId &&
      userPoolClientId &&
      !userPoolId.includes("Token[") &&
      !userPoolClientId.includes("Token[");

    if (!isValidConfig) {
      console.error(
        "[ERROR] Invalid user pool configuration. Cannot authenticate."
      );
      console.error("Please check your environment variables:");
      console.error("VITE_APP_USER_POOL_ID:", userPoolId);
      console.error("VITE_APP_USER_POOL_CLIENT_ID:", userPoolClientId);
      setIsAuthenticated(false);
      setRuntimeContext({
        region,
        userPoolId: userPoolId || "",
        userPoolWebClientId: userPoolClientId || "",
      });
      return;
    }

    // Original authentication logic
    try {
      const user = await getCurrentUser();
      const attributes = await fetchUserAttributes();
      const session = await fetchAuthSession();
      const groups =
        session.tokens?.accessToken?.payload["cognito:groups"] || [];
      setRuntimeContext({
        region,
        userPoolId,
        userPoolWebClientId: userPoolClientId,
        user: { ...user, attributes, groups },
      });
      setIsAuthenticated(true);
    } catch (error) {
      console.log("[INFO] User not authenticated:", error);
      setIsAuthenticated(false);
      setRuntimeContext({
        region,
        userPoolId,
        userPoolWebClientId: userPoolClientId,
      });
    }
  };

  const AuthWrapper: React.FC<any> = useCallback(
    ({ children }) => (
      <ThemeProvider theme={theme}>
        <Authenticator hideSignUp={true}>
          {({ user }) => {
            if (user) {
              // When authenticated, return children without centering
              return children;
            }
            // When not authenticated (showing login), return null
            return null;
          }}
        </Authenticator>
      </ThemeProvider>
    ),
    [theme]
  );

  if (isAuthenticated === null) {
    return (
      <div className="auth-container">
        <div className="auth-card">
          <div style={{ textAlign: "center", padding: "20px" }}>Loading...</div>
        </div>
      </div>
    );
  }

  // If authentication is bypassed, render the app directly without Authenticator
  if (isBypassAuth) {
    return (
      <RuntimeConfigContext.Provider
        value={{ runtimeContext, setRuntimeContext }}
      >
        {children}
      </RuntimeConfigContext.Provider>
    );
  }

  // If authenticated normally, use AuthWrapper without centering
  if (isAuthenticated) {
    return (
      <AuthWrapper>
        <RuntimeConfigContext.Provider
          value={{ runtimeContext, setRuntimeContext }}
        >
          {children}
        </RuntimeConfigContext.Provider>
      </AuthWrapper>
    );
  }

  // If not authenticated (showing login), render at root level
  return (
    <>
      {!isAuthenticated && (
        <div className="auth-container">
          <div className="auth-card">
            <ThemeProvider theme={theme}>
              <Authenticator hideSignUp={true}>
                {({ user }) => {
                  if (user) {
                    return <div></div>;
                  }
                  return <div></div>;
                }}
              </Authenticator>
            </ThemeProvider>
          </div>
        </div>
      )}
      {isAuthenticated && (
        <RuntimeConfigContext.Provider
          value={{ runtimeContext, setRuntimeContext }}
        >
          {children}
        </RuntimeConfigContext.Provider>
      )}
    </>
  );
};

export default Auth;
