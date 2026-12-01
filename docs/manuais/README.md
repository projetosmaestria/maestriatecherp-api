# Manuais de referência

Documentos externos (bancos, órgãos públicos, integrações) usados para desenvolver e conferir rotinas do SAX Web.
Guarde aqui o arquivo original, sem alterar, numa pasta por assunto, e registre-o na tabela abaixo. O código que
implementa o manual deve citar o caminho e a versão usada.

Nome do arquivo: `<origem>_<assunto>_<versão>_<AAAA-MM do documento>.<ext>`.

| Arquivo | Origem | Assunto | Versão / data | Usado em |
|---|---|---|---|---|
| [bancos/sicredi/sicredi_pagamento_fornecedor_cnab240_v1.4_2024-04.pdf](bancos/sicredi/sicredi_pagamento_fornecedor_cnab240_v1.4_2024-04.pdf) | Banco Cooperativo Sicredi | Pagamento a fornecedor — layout CNAB 240 Febraban (remessa, retorno, cancelamento; TED, crédito em conta, PIX, PIX QR Code, boletos, tributos, DARF/GPS) | v1.4 — 04/2024 | Pagamentos por remessa (`services/financeiro/remessa_pagamento/cnab240_sicredi.js`, 09/11/2026) |
| [bancos/sicredi/sicredi_pagamento_fornecedor_cnab240_v1.4_especificacao.md](bancos/sicredi/sicredi_pagamento_fornecedor_cnab240_v1.4_especificacao.md) | Transcrição do manual acima | Todos os registros e segmentos com posições, tabelas de códigos, ocorrências G099, retorno, validações e os 16 pontos ambíguos do manual (seção 8) | v1.4 — transcrita em 09/11/2026 | Referência do gerador e do leitor do CNAB; confira no PDF em caso de dúvida |
| [bancos/sicoob/sicoob_cobranca_layout_cnab240_2024-10.xls](bancos/sicoob/sicoob_cobranca_layout_cnab240_2024-10.xls) | Sicoob (planilha "Layout CNAB240" da biblioteca de documentos do Sicoob) | Cobrança bancária — remessa e retorno CNAB 240 (P, Q, R, S, Y-50, T, U), especificação do boleto, DV do nosso número | Atualização 18/03/2020, salva em 15/10/2024 | Remessa/retorno de boletos Sicoob (30/11/2026) |
| [bancos/sicoob/cnab240_cobranca.md](bancos/sicoob/cnab240_cobranca.md) | Transcrição da planilha acima + conferência com o ACBr (`ACBrBancoSicoob.pas`, commit eddbfd9e) | Posições de todos os registros, códigos de movimento, ocorrências e motivos, DV do nosso número, diferenças planilha × ACBr e pontos a confirmar | 30/11/2026 | Referência do gerador e do leitor do CNAB 240 de cobrança Sicoob |
| [bancos/caixa/caixa_cobranca_sigcb_cnab240_2017-04.pdf](bancos/caixa/caixa_cobranca_sigcb_cnab240_2017-04.pdf) | Caixa Econômica Federal — "Leiaute de Arquivo Eletrônico Padrão CNAB 240 — Cobrança Bancária CAIXA — SIGCB" (cópia íntegra obtida em afsys.com.br; o link do caixa.gov.br bloqueia acesso automatizado) | Cobrança registrada SIGCB — remessa (P, Q, R, S, Y), pré-crítica (W) e retorno (T, U, Y), notas explicativas e códigos | Abril/2017 | Remessa/retorno de boletos Caixa (30/11/2026) |
| [bancos/caixa/cnab240_sigcb_cobranca.md](bancos/caixa/cnab240_sigcb_cobranca.md) | Transcrição do manual acima + conferência com o ACBr (`ACBrBancoCaixa.pas`, commit 95b644f2) e o laravel-boleto | Posições de todos os registros, versões de layout (101/060, 050/030, 107/067), nosso número e DVs, campo livre do código de barras, ocorrências e motivos, diferenças manual × ACBr e pontos a confirmar | 30/11/2026 | Referência do gerador e do leitor do CNAB 240 de cobrança Caixa |
