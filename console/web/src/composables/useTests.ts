import {
  scaffoldListSchema,
  storedTestSchema,
  testCheckSchema,
  testListSchema,
} from "@shared/api";
import type { IStoredTest, ITestCheck, ITestList } from "@shared/types";
import { z } from "zod";
import { ref, toValue, watch, type MaybeRefOrGetter, type Ref } from "vue";
import { getJson, messageOf, postJson } from "@/lib/api";
import { testApiUrl } from "@/lib/paths";

// The Tests pages' data (console/server/tests/): an environment's tests, one stored test, the
// scaffolds, and the writes — each answer checked with the shared schemas.

interface ILoaded<TValue> {
  value: Ref<TValue | null>;
  loading: Ref<boolean>;
  error: Ref<string | null>;
  reload: () => Promise<void>;
}

function useLoaded<TValue>(
  url: () => string | null,
  read: (url: string) => Promise<TValue>
): ILoaded<TValue> {
  const value: Ref<TValue | null> = ref(null);
  const loading = ref(false);
  const error = ref<string | null>(null);
  let latest = 0;
  async function reload(): Promise<void> {
    latest += 1;
    const asked = latest;
    const target = url();
    if (target === null) {
      value.value = null;
      return;
    }
    loading.value = true;
    error.value = null;
    try {
      const answer = await read(target);
      if (asked === latest) {
        value.value = answer;
      }
    } catch (failure) {
      if (asked === latest) {
        error.value = messageOf(failure);
      }
    } finally {
      if (asked === latest) {
        loading.value = false;
      }
    }
  }
  watch(url, () => void reload(), { immediate: true });
  return { value, loading, error, reload };
}

export function useTestList(
  env: MaybeRefOrGetter<string | null>
): ILoaded<ITestList> {
  return useLoaded(
    () => {
      const name = toValue(env);
      return name === null
        ? null
        : `/api/tests?${new URLSearchParams({ env: name })}`;
    },
    (url) => getJson(url, testListSchema)
  );
}

export function useStoredTest(
  testPath: MaybeRefOrGetter<string | null>
): ILoaded<IStoredTest> {
  return useLoaded(
    () => {
      const target = toValue(testPath);
      return target === null ? null : testApiUrl(target);
    },
    (url) => getJson(url, storedTestSchema)
  );
}

export function useScaffolds(): ILoaded<{ tier: string; yaml: string }[]> {
  return useLoaded(
    () => "/api/tests/scaffolds",
    async (url) => (await getJson(url, scaffoldListSchema)).scaffolds
  );
}

export function checkTest(testPath: string, yaml: string): Promise<ITestCheck> {
  return postJson(
    "/api/tests/check",
    { path: testPath, yaml },
    testCheckSchema
  );
}

/** A new stored test, or a new version of one (basedOn: the hash it was opened at). */
export function saveTest(
  testPath: string,
  yaml: string,
  basedOn: string | null
): Promise<IStoredTest> {
  return basedOn === null
    ? postJson("/api/tests", { path: testPath, yaml }, storedTestSchema)
    : postJson(
        testApiUrl(testPath, "/versions"),
        { yaml, basedOn },
        storedTestSchema
      );
}

export function promoteTest(
  testPath: string,
  version: number
): Promise<IStoredTest> {
  return postJson(
    testApiUrl(testPath, "/promote"),
    { version },
    storedTestSchema
  );
}

export function deleteTest(testPath: string): Promise<{ deleted: string }> {
  return postJson(
    testApiUrl(testPath, "/delete"),
    {},
    z.object({ deleted: z.string() })
  );
}
