# Manuais de referência

Documentos externos (bancos, órgãos públicos, integrações) usados para desenvolver e conferir rotinas do SAX Web.
Guarde aqui o arquivo original, sem alterar, numa pasta por assunto, e registre-o na tabela abaixo. O código que
implementa o manual deve citar o caminho e a versão usada.

Nome do arquivo: `<origem>_<assunto>_<versão>_<AAAA-MM do documento>.<ext>`.

| Arquivo | Origem | Assunto | Versão / data | Usado em |
|---|---|---|---|---|
| [bancos/sicredi/sicredi_pagamento_fornecedor_cnab240_v1.4_2024-04.pdf](bancos/sicredi/sicredi_pagamento_fornecedor_cnab240_v1.4_2024-04.pdf) | Banco Cooperativo Sicredi | Pagamento a fornecedor — layout CNAB 240 Febraban (remessa, retorno, cancelamento; TED, crédito em conta, PIX, PIX QR Code, boletos, tributos, DARF/GPS) | v1.4 — 04/2024 | Pagamentos por remessa (`services/financeiro/remessa_pagamento/cnab240_sicredi.js`, 09/11/2026) |
| [bancos/sicredi/sicredi_pagamento_fornecedor_cnab240_v1.4_especificacao.md](bancos/sicredi/sicredi_pagamento_fornecedor_cnab240_v1.4_especificacao.md) | Transcrição do manual acima | Todos os registros e segmentos com posições, tabelas de códigos, ocorrências G099, retorno, validações e os 16 pontos ambíguos do manual (seção 8) | v1.4 — transcrita em 09/11/2026 | Referência do gerador e do leitor do CNAB; confira no PDF em caso de dúvida |
