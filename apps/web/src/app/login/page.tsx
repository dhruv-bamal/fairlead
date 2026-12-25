import { LoginForm } from "@/components/login-form";
import { Mark } from "@/components/mark";

export const metadata = { title: "Sign in" };

export default function LoginPage() {
  return (
    <main className="grid min-h-dvh place-items-center p-6">
      <div className="w-full max-w-80">
        <div className="mb-8 flex items-center gap-2.5 text-lg font-semibold"><Mark size={26} /> Fairlead</div>
        <LoginForm />
        <p className="mt-6 text-xs text-muted">This is a private app with a single account.</p>
      </div>
    </main>
  );
}
