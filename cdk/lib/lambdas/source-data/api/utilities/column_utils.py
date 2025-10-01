"""
Utility functions for handling column names consistently across the system
"""

def trim_column_name(column_name):
    """
    Trim whitespace from column names and handle None/empty values
    
    Args:
        column_name: The column name to trim
        
    Returns:
        str: Trimmed column name or empty string if None/empty
    """
    if column_name is None:
        return ''
    return str(column_name).strip()

def trim_column_names_dict(data_dict):
    """
    Trim whitespace from all keys in a dictionary (for CSV row data)
    
    Args:
        data_dict: Dictionary with potentially untrimmed keys
        
    Returns:
        dict: Dictionary with trimmed keys
    """
    if not data_dict:
        return {}
    
    return {trim_column_name(k): v for k, v in data_dict.items()}

def trim_column_names_list(column_list):
    """
    Trim whitespace from a list of column names
    
    Args:
        column_list: List of column names
        
    Returns:
        list: List with trimmed column names
    """
    if not column_list:
        return []
    
    return [trim_column_name(col) for col in column_list]