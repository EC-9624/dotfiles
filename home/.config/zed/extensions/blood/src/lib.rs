use zed_extension_api as zed;

struct BloodExtension;

impl zed::Extension for BloodExtension {
    fn new() -> Self {
        Self
    }

    fn language_server_command(
        &mut self,
        _language_server_id: &zed::LanguageServerId,
        worktree: &zed::Worktree,
    ) -> zed::Result<zed::Command> {
        let env = worktree.shell_env();
        let command = worktree
            .which("blood")
            .or_else(|| {
                env.iter()
                    .find(|(k, _)| k == "HOME")
                    .map(|(_, home)| format!("{home}/.blood/bin/blood"))
            })
            .ok_or_else(|| {
                "Could not find `blood` binary on PATH or in ~/.blood/bin/blood".to_string()
            })?;

        Ok(zed::Command {
            command,
            args: vec!["lsp".to_string()],
            env,
        })
    }
}

zed::register_extension!(BloodExtension);
