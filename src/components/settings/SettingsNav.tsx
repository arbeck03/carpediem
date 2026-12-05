import { t as translate } from "../../i18n/language";
interface SettingsNavProps {
  active: string;
  onChange: (section: string) => void;
}

const sections: { id: string; label: string; desktopOnly?: boolean }[] = [
  { id: 'general', label: translate("General") },
  // Keyboard shortcuts are for the desktop layout only.
  { id: 'shortcuts', label: translate("Shortcuts"), desktopOnly: true },
  { id: 'account', label: translate("Account") },
  { id: 'notifications', label: translate("Notifications") },
  { id: 'devices', label: translate("Phone & watch") },
];

export function SettingsNav({ active, onChange }: SettingsNavProps) {
  return (
    <nav className="flex flex-col gap-4">
      {sections.map((section) => {
        const isActive = section.id === active;
        return (
          <button
            key={section.id}
            onClick={() => onChange(section.id)}
            className={`${section.desktopOnly ? 'max-lg:hidden ' : ''}font-label-md text-[12px] leading-[16px] uppercase tracking-[0.1em] lg:text-[14px] lg:leading-[20px] lg:normal-case lg:tracking-normal transition-colors py-3 px-5 rounded-full flex justify-between items-center text-left ${
              isActive
                ? 'text-on-secondary-container bg-secondary-container lg:font-semibold'
                : 'text-on-surface-variant lg:font-medium hover:text-on-surface hover:bg-surface-container-low group'
            }`}
          >
            {section.label}
            <span
              className={`material-symbols-outlined text-[14px] transition-opacity ${
                isActive ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
              }`}
            >
              arrow_forward
            </span>
          </button>
        );
      })}
    </nav>
  );
}
