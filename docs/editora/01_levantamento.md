# Editora: Tipos de periódico, Periodicidades e Periódicos (401, 402, 403)

Migração das três telas do SAX desktop (módulo Editora) para o SAX Web, em 18/12/2026.

## Desktop consultado

- `EDITORA/View/untTipoPeriodico`, `untPeriodicidade`, `untPeriodico`; `EDITORA/Model/cla*`; `conTabPrecos`.
- Menu `u_menueditora.pas` (o desktop só confere a `.01`); `PERMISSOES.xml` 401/402/403 com Consultar, Novo,
  Alterar, Excluir e Relatórios; `EDITORA-TREEVIEW.TRV`.
- Sem parâmetros `ZCAD_PARA*`/`ZCAD_EMPR*` e sem menu de contexto (`PopupMenu`) nas três telas.

## Tabelas (`${DB_PREFIX}_principal`)

| Tabela | Uso |
|---|---|
| `editora_tipoperiodico` | tipo (`periodico` único, `dataInicio`, `observacoes`) |
| `editora_periodicidade` | periodicidade (`periodicidade` única, `periodoDias`) |
| `editora_periodico` | periódico (tipo, periodicidade, editor `publico.cad_vend`, dia, datas, `status`, valor do exemplar, assinaturas, serviço) |
| `editora_precosperiodico` | planos de assinatura (tabela de preço, periodicidade, mídia, quantidade de edições, valor, promoção, validade); único por tabela + periódico + mídia + periodicidade + quantidade |
| `editora_midias` | mídias (só leitura na web; a tela 404 continua no desktop) |
| `editora_edicao`, `editora_planoperiodico`, `editora_midiasperiodico`, `editora_planos`, `pro_orca`, `ser_orca`, `publico.tab_precos` | vínculos que impedem a exclusão |

Sem mudança de estrutura e sem script de banco. As bases de teste `engepad`/`demo` têm as tabelas vazias;
`eletran2015` e `zangraf` não têm o módulo.

## Decisões aprovadas

1. Módulo Editora (10) ativo no SAX Web, com o menu do desktop; o que não foi migrado aparece com a marca "desktop".
2. Tipo de periódico e Periodicidade sem prévia e sem "Mais ações".
3. Periódico com prévia; planos de assinatura dentro do formulário; sem "Mais ações" (o desktop não tem menu de contexto).
4. Mídia escolhida numa lista simples (`editora_midias`) no plano de assinatura; a tela Mídias (404) veio na etapa 2.
5. "Gerar edições" e a tela Edições (009): fora do escopo (decisão de 19/12/2026); continuam só no SAX desktop.
6. Permissões 401, 402 e 403 (.01 a .05) conferidas no front e na API.
7. Registro em uso não é excluído (409); o periódico é inativado.
8. Textos como o usuário digitou; nome repetido conferido sem diferenciar maiúsculas.
9. Sem mudança de estrutura no banco.
10. Entrega completa: demo, testes de tela, posts da wiki, novidade e artefato de refatoração.

## API

`/editora/tipo_periodico`, `/editora/periodicidade`, `/editora/periodico` (+ `/editora/periodico/midias`), `/editora/midia`:
listagem com colunas escolhidas e filtro avançado, `/filtros` (catálogo), leitura, inclusão, alteração e exclusão
em lote (tudo ou nada, 409 com o uso), auditoria em `log_alteracao`.

## Fora do escopo

- Edições (009) e Gerar edições: retiradas do planejamento em 19/12/2026 a pedido do usuário. No desktop cada edição é
  um produto (código da edição = código do produto, permissão 009); continuam só no SAX desktop.

## Etapa 2: Mídias (404)

Desktop: `EDITORA/View/untMidias.pas`, `Model/claMidias.pas`, `Controller/conMidias.pas` (grid com código e descrição;
404.02 ao gravar, 404.04 ao excluir). Tabela `principal.editora_midias` (`id`, `Descricao` varchar(255) única), sem
mudança no banco. Usada por `editora_precosperiodico.Id_Midia` (mídia do plano de assinatura, sem chave estrangeira),
`editora_midiasperiodico.id_Midias` e `editora_midiasedicao.id_Midias` (chaves estrangeiras do desktop).

Decisões (19/12/2026): tela no padrão (listagem, filtro avançado, colunas, exportação, histórico), sem prévia e sem
"Mais ações"; mídia repetida avisada sem diferenciar maiúsculas (409); mídia em plano, periódico ou edição não é
excluída (409 com o uso de cada uma); permissão 404 (.01 a .05) do desktop. Tela `general/periodical_media`.
