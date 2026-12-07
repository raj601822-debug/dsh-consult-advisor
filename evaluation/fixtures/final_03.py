import configparser

def load_config(path):
    parser = configparser.ConfigParser()
    parser.read(path, encoding='utf-8')
    return parser
