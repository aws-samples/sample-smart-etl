'''********************************************************************************************************************
 *  Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.                                                *
 *                                                                                                                    *
 *  Licensed under the Amazon Software License (the "License"). You may not use this file except in compliance        *
 *  with the License. A copy of the License is located at                                                             *
 *                                                                                                                    *
 *     https://aws.amazon.com/asl/                                                                                    *
 *                                                                                                                    *
 *  or in the "license" file accompanying this file. This file is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES *
 *  OR CONDITIONS OF ANY KIND, express or implied. See the License for the specific language governing permissions    *
 *  and limitations under the License.                                                                                *
 *******************************************************************************************************************'''

import os
import requests
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from jose import JWTError, jwt
from api.schema.user import User

security = HTTPBearer()

REGION = os.environ.get("REGION", "ap-southeast-2")
USER_POOL_ID = os.environ.get("USER_POOL_ID", "")
CLIENT_ID = os.environ.get("CLIENT_ID", "")


def verify_token(token: str) -> dict:
    try:
        # Log environment variables
        print(f"DEBUG - USER_POOL_ID: {USER_POOL_ID}")
        print(f"DEBUG - CLIENT_ID: {CLIENT_ID}")
        print(f"DEBUG - REGION: {REGION}")
        
        # Print token details
        header = jwt.get_unverified_header(token)
        print(f"DEBUG - Token header: {header}")
        
        # Log JWKS URL
        url = f"https://cognito-idp.{REGION}.amazonaws.com/{USER_POOL_ID}/.well-known/jwks.json"
        print(f"DEBUG - JWKS URL: {url}")
        
        # Fetch keys and log
        response = requests.get(url)
        print(f"DEBUG - JWKS Response status: {response.status_code}")
        keys = response.json()["keys"]
        print(f"DEBUG - Number of keys: {len(keys)}")
        
        # Find matching key
        key = None
        for k in keys:
            if k["kid"] == header["kid"]:
                key = k
                print(f"DEBUG - Found matching key with kid: {k['kid']}")
                break
        
        if not key:
            print(f"DEBUG - No matching key found for kid: {header['kid']}")
            raise Exception("No matching key found")
        
        # The JWT returned from the Identity Provider may contain an at_hash
        # jose jwt.decode verifies id_token with access_token by default if it contains at_hash
        # See : https://github.com/mpdavis/python-jose/blob/4b0701b46a8d00988afcc5168c2b3a1fd60d15d8/jose/jwt.py#L59
        # Since we are not using an access token in the app, skipping the verification of the at_hash.
        # so we will disable the verify_at_hash check.
        print(f"DEBUG - Decoding with audience: {CLIENT_ID}")
        decoded = jwt.decode(
            token,
            key,
            algorithms=["RS256"],
            options={"verify_at_hash": False},
            audience=CLIENT_ID,
        )
        print(f"DEBUG - Token successfully decoded")
        return decoded
    except Exception as e:
        # Log the specific exception
        print(f"DEBUG - Token verification error: {str(e)}")
        print(f"DEBUG - Exception type: {type(e).__name__}")
        raise e


def get_current_user(token: HTTPAuthorizationCredentials = Depends(security)):
    try:
        print(f"DEBUG - Starting get_current_user")
        print(f"DEBUG - Token scheme: {token.scheme}")
        print(f"DEBUG - Token credentials length: {len(token.credentials)}")
        
        decoded = verify_token(token.credentials)
        print(f"DEBUG - Decoded token claims: {decoded}")
        
        # Check if required fields exist
        if "sub" not in decoded:
            print("DEBUG - Error: 'sub' claim missing from token")
        if "cognito:username" not in decoded:
            print("DEBUG - Error: 'cognito:username' claim missing from token")
        
        # Return user information
        user = User(
            id=decoded["sub"],
            name=decoded["cognito:username"],
            groups=decoded.get("cognito:groups", []),
        )
        print(f"DEBUG - User created successfully: {user}")
        return user
    except IndexError as e:
        print(f"DEBUG - IndexError: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Could not validate credentials: IndexError - {str(e)}",
            headers={"WWW-Authenticate": "Bearer"},
        )
    except JWTError as e:
        print(f"DEBUG - JWTError: {str(e)}")
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Could not validate credentials: JWTError - {str(e)}",
            headers={"WWW-Authenticate": "Bearer"},
        )
    except Exception as e:
        print(f"DEBUG - Unexpected error in get_current_user: {str(e)}")
        print(f"DEBUG - Exception type: {type(e).__name__}")
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Could not validate credentials: {type(e).__name__} - {str(e)}",
            headers={"WWW-Authenticate": "Bearer"},
        )
