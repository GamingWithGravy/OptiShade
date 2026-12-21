# FS24 Native Tonemapper License

Copyright (c) 2026 Sandro Vitalini. All rights reserved.

The FS24 Native Tonemapper is proprietary software by Sandro Vitalini (the licensor). This covers the
add-on, its shader code and tone mappers (Natural eye, Film and Custom curve),
the EFB tablet app, the install and build scripts, the tools, the tests and the documentation, in this
repository and in every release package, except the parts listed under "Parts under other licenses".

It is licensed to you under the PolyForm Strict License 1.0.0 (below), with the additional permissions
below. All rights not expressly granted are reserved.

In short (the license text governs): you may install and use the released add-on and read its source
code for any noncommercial purpose. You may not distribute it (no re-uploads, mirrors, repacks or
bundles with other add-ons), and you may not change it or publish works based on it. OptiShade may
install the official release for its users (see "Additional permission: installation through
OptiShade").

## Additional permission

You may publish screenshots, videos and live streams that show the software in use, including monetized
ones. This permission does not allow distributing the software or any part of it.

## Additional permission: installation through OptiShade

The developer of OptiShade (the launcher for Microsoft Flight Simulator 2024 published under that name)
may let users install the FS24 Native Tonemapper through OptiShade. For this, OptiShade may, on a
user's computer and at that user's request:

- download an official release package from the release page of the licensor's GitHub repository,
  https://github.com/SVitalini/FS24-Native-Tonemapper/releases;
- check and unpack it, copy its files to the places its README names (the FS24 game folder and the
  Community folder) and run the tools that come with it, such as the shader preparation;
- update that installation to a newer official release, and remove it again.

Conditions:

- The files are installed exactly as released. OptiShade does not change them and adds no files of its
  own to the add-on. Keeping the user's own settings (FS24NativeTonemapper.ini) and preset files during
  an update or a new installation is not a change.
- Every package comes from the release page above. OptiShade does not upload the software or any part
  of it anywhere else and does not include it in its own downloads. Keeping a downloaded package on the
  user's computer, only to install it there, is allowed.
- Installing the software through OptiShade is free of charge for the user and does not depend on a
  payment, donation or subscription.
- Before the installation, OptiShade names the software as "FS24 Native Tonemapper by Sandro Vitalini"
  and shows a link to this license. Each user gets their license for the software directly from the
  licensor, under these terms.
- OptiShade does not present the software as its own work or as part of OptiShade.

This permission is given to the developer of OptiShade only and cannot be transferred or sublicensed.
The licensor may end it for releases published after a written notice to that developer. Installations
made before the notice stay licensed to their users under these terms.

## Parts under other licenses

These parts are not the licensor's work. They keep their own licenses, which this license does not
change or restrict; see licenses/NOTICES.txt and the license texts in licenses/.

- third_party/: ReShade SDK headers (Patrick Mours, BSD-3-Clause), Dear ImGui (Omar Cornut, MIT),
  nlohmann/json (Niels Lohmann, MIT; contains code from Google Abseil under the Apache License 2.0).
- src/camera/: DXBC/DXIL helpers and shader recognition from Camera FX Off 1.1.1 by PdPanoo (MIT,
  src/camera/LICENSE).
- references/: Oklab (Björn Ottosson, MIT) and the film
  profiles derived from spektrafilm (Andrea Volpato, CC BY-SA 4.0).
- src/film_data.hlsli and tests/film_vectors.hpp: film data derived from spektrafilm by Andrea Volpato,
  licensed under CC BY-SA 4.0. Only these data are under CC BY-SA 4.0; the code that uses them
  (src/film.hlsli, src/native_curves.hlsl, tools/film_reference.py) is covered by this license.
- Code adapted from MIT-licensed work: the camera effects (src/camera_module.cpp, after Camera FX Off by
  PdPanoo), the Oklab conversions (Björn Ottosson) and
  the EFB app registration (Rafael Coelho). Their MIT notices apply to the parts taken from them; the
  licensor's changes and additions are covered by this license.

Microsoft Flight Simulator is a trademark of Microsoft Corporation, ReShade is by Patrick Mours, and
Kodak, Vision3 and Vision Premier are trademarks of Eastman Kodak Company, Fujifilm and Eterna of FUJIFILM
Corporation. The FS24 Native Tonemapper is an independent project and is not affiliated with or endorsed by
any of them.

---

# PolyForm Strict License 1.0.0

<https://polyformproject.org/licenses/strict/1.0.0>

## Acceptance

In order to get any license under these terms, you must agree to them as both strict obligations and conditions to all your licenses.

## Copyright License

The licensor grants you a copyright license for the software to do everything you might do with the software that would otherwise infringe the licensor's copyright in it for any permitted purpose, other than distributing the software or making changes or new works based on the software.

## Patent License

The licensor grants you a patent license for the software that covers patent claims the licensor can license, or becomes able to license, that you would infringe by using the software.

## Noncommercial Purposes

Any noncommercial purpose is a permitted purpose.

## Personal Uses

Personal use for research, experiment, and testing for the benefit of public knowledge, personal study, private entertainment, hobby projects, amateur pursuits, or religious observance, without any anticipated commercial application, is use for a permitted purpose.

## Noncommercial Organizations

Use by any charitable organization, educational institution, public research organization, public safety or health organization, environmental protection organization, or government institution is use for a permitted purpose regardless of the source of funding or obligations resulting from the funding.

## Fair Use

You may have "fair use" rights for the software under the law. These terms do not limit them.

## No Other Rights

These terms do not allow you to sublicense or transfer any of your licenses to anyone else, or prevent the licensor from granting licenses to anyone else.  These terms do not imply any other licenses.

## Patent Defense

If you make any written claim that the software infringes or contributes to infringement of any patent, your patent license for the software granted under these terms ends immediately. If your company makes such a claim, your patent license ends immediately for work on behalf of your company.

## Violations

The first time you are notified in writing that you have violated any of these terms, or done anything with the software not covered by your licenses, your licenses can nonetheless continue if you come into full compliance with these terms, and take practical steps to correct past violations, within 32 days of receiving notice.  Otherwise, all your licenses end immediately.

## No Liability

***As far as the law allows, the software comes as is, without any warranty or condition, and the licensor will not be liable to you for any damages arising out of these terms or the use or nature of the software, under any kind of legal claim.***

## Definitions

The **licensor** is the individual or entity offering these terms, and the **software** is the software the licensor makes available under these terms.

**You** refers to the individual or entity agreeing to these terms.

**Your company** is any legal entity, sole proprietorship, or other kind of organization that you work for, plus all organizations that have control over, are under the control of, or are under common control with that organization.  **Control** means ownership of substantially all the assets of an entity, or the power to direct its management and policies by vote, contract, or otherwise.  Control can be direct or indirect.

**Your licenses** are all the licenses granted to you for the software under these terms.

**Use** means anything you do with the software requiring one of your licenses.
