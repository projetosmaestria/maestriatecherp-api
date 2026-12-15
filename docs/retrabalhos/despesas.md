# Retrabalhos — despesas (15/12/2026)

Sem chamado: Melhoria interna. Substitui o campo único "Outros custos" do retrabalho por **várias despesas**, lançadas
no SAX Web ou no aplicativo, com o comprovante (foto ou PDF) lido pela API. A despesa fica gravada **sem financeiro**:
o título a pagar só é gerado quando ela é aprovada.

## Decisões aprovadas (15/12/2026)

1. O título gerado vai para o **fornecedor do comprovante**, em aberto (não há reembolso ao responsável).
2. **Aprovar = gerar o título**, um passo só (função 1048.11).
3. Plano financeiro, centro de custo e vencimento (e o fornecedor) são opcionais no lançamento (app ou web) e
   **obrigatórios só na aprovação**, feita só pelo SAX Web.
4. Os "Outros custos" de cada retrabalho viraram uma despesa aprovada sem título (origem `M`); o campo saiu da tela e a
   API o ignora. As colunas `OUTROS_CUSTOS`/`OUTROS_CUSTOS_DESCRICAO` ficam na tabela até um script futuro (a API anterior
   ainda as lê enquanto o cliente não recebe a nova).
5. Quem tem a 1048.10 lança despesa em qualquer retrabalho (das empresas liberadas).
6. Leitura do comprovante **na própria API, sem serviço externo**; só sugere os campos, o usuário confere antes de gravar.
   Leitura por IA com visão fica para depois (exigiria aceite do cliente e custo por imagem).

## Regras

- Situação: `P` aguardando aprovação (altera, exclui) → `A` aprovada (travada; o título fica no Contas a pagar) ou `R`
  recusada (motivo obrigatório; pode ser excluída, não alterada).
- Lançamento: data (não futura), descrição e valor obrigatórios; fornecedor, documento, vencimento, plano e centro opcionais.
- Aprovação (uma ou várias, tudo ou nada): os dados do corpo completam o que a despesa não tem (plano e centro do corpo
  valem para todas). Passa pelas regras do Contas a pagar (empresa liberada, fornecedor liberado ao colaborador, centro
  de custo obrigatório da empresa, teto de gastos). Título: empresa do retrabalho, documento = número do comprovante (ou
  `RET<retrabalho>-<despesa>`), histórico "Retrabalho N - despesa M: descrição (doc. X)", competência do vencimento,
  em aberto; entra na alçada pelo gatilho de `ct_pagar`. Auditoria da despesa e do título.
- Custo do retrabalho = material + mão de obra + despesas pendentes e aprovadas (recusadas ficam fora).
- Comprovante: `retrabalho_anexo` com `DESPESA` preenchido (fora das fotos do retrabalho); some com a despesa.

## Leitura do comprovante (`utils/leitura_comprovante.js`)

1. QR code / código de barras (zxing): a chave de 44 dígitos da NF-e/NFC-e (dígito verificador conferido) dá CNPJ do
   emitente, modelo, série e número com certeza (`confianca: certo`).
2. Texto (tesseract.js, português; dados do idioma no pacote `@tesseract.js-data/por`, sem download): CNPJ/CPF com dígito
   conferido (ignorando o CNPJ das próprias empresas), valor ("valor total", "valor pago", "total"; senão o maior valor),
   data (até 2 anos para trás, não futura), número do documento e nome do emitente (`confianca: provavel`).
3. Fornecedor pelo CNPJ/CPF em `publico.cad_forn`; sem cadastro, aviso com o documento e o nome lido.

Só imagens (JPG, PNG, WEBP, HEIC, GIF); PDF devolve `lido: false` com o motivo. Prova com comprovantes fictícios
(15/12/2026): cupom NFC-e com QR em ~1,8 s (fornecedor, número, valor, data e nome); recibo simples inclinado e borrado
em ~0,4 s (CNPJ, valor, data e nome). Recibo à mão e foto ruim: leitura fraca, o usuário digita.

## API

| Método e rota | Permissão | Uso |
|---|---|---|
| `GET /retrabalho/:id/despesas` | 1048.01 | despesas, totais e `permissoes { lancar, aprovar }` |
| `GET /retrabalho/despesas` | 1048.01 | fila (padrão `situacao=P`), filtros `retrabalho`, `fornecedor`, `data_inicio`/`data_fim`, `busca` |
| `GET /retrabalho/despesa/:despesaId` | 1048.01 | uma despesa |
| `POST /retrabalho/:id/despesas` | 1048.10 | lança, com `comprovante { nome, conteudo }` opcional |
| `PUT /retrabalho/despesa/:despesaId` | 1048.10 | altera a pendente; `comprovante` troca, `remover_comprovante` tira |
| `DELETE /retrabalho/despesas?ids=` | 1048.10 | exclui (tudo ou nada; aprovada → 409) |
| `POST /retrabalho/despesas/ler_comprovante` | 1048.10 | sugestão da leitura, sem gravar |
| `POST /retrabalho/despesas/aprovar` | 1048.11 | aprova e gera os títulos (422 com o que falta, 403 teto de gastos) |
| `POST /retrabalho/despesas/recusar` | 1048.11 | recusa com o motivo |

Listagem/filtros: colunas `despesas` e `despesas_pendentes`; campos do filtro avançado `despesas`, `despesas_pendentes`
e `tem_despesa_pendente`; filtro pronto "Com despesas a aprovar".

## Banco

`scripts_banco/script_retrabalho_despesas.sql` (versão do desktop em `versao_sax/`): tabela `retrabalho_despesa`, coluna
`retrabalho_anexo.DESPESA`, migração dos "Outros custos" e funções 1048.10/1048.11 (também no `PERMISSOES.xml` do desktop).
