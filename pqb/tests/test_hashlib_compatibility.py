"""Package imports on Python builds without OpenSSL's RIPEMD-160 provider."""
import os
import subprocess
import sys
import tempfile
import textwrap
import unittest


class TestHashlibCompatibility(unittest.TestCase):
    def run_python(self, code):
        # A fresh interpreter keeps the hashlib fallback out of the test runner.
        with tempfile.TemporaryDirectory() as home:
            env = dict(os.environ, PQB_HOME=home, PQB_VAULT='')
            result = subprocess.run([sys.executable, '-c', textwrap.dedent(code)],
                                    env=env, capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)

    def test_import_supplies_ripemd160_when_the_provider_is_missing(self):
        self.run_python('''
            import hashlib
            original = hashlib.new

            def without_ripemd160(name, data=b'', **kwargs):
                if str(name).lower() == 'ripemd160':
                    raise ValueError('unsupported hash type ripemd160')
                return original(name, data, **kwargs)

            hashlib.new = without_ripemd160
            import pqb

            # Published RIPEMD-160 vectors, also used by the vendored Core tests.
            assert hashlib.new('ripemd160').hexdigest() == (
                '9c1185a5c5e9fc54612808977ee8f548b2258d31')
            digest = hashlib.new('ripemd160', b'a')
            digest.update(b'bc')
            assert digest.hexdigest() == '8eb208f7e05d987a9b044a8e98c6b087f15a0bfc'
            assert hashlib.new('sha256', b'abc').digest() == hashlib.sha256(b'abc').digest()
        ''')

    def test_import_preserves_an_available_backend(self):
        self.run_python('''
            import hashlib
            original = hashlib.new

            def available(name, data=b'', **kwargs):
                if str(name).lower() == 'ripemd160':
                    return object()
                return original(name, data, **kwargs)

            hashlib.new = available
            import pqb
            assert hashlib.new is available
        ''')


if __name__ == '__main__':
    unittest.main()
