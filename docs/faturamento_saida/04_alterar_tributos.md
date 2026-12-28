# Gerenciador de faturamentos: alterar tributos da nota

Levantamento de 24/12/2026, com as decisões aprovadas no mesmo dia. Fontes: `../newsax` (ramo develop), `VENDAS/AltTributos.pas` (Totaliza, l. 1752; RecalculaParcelas, l. 1902; gravação, l. 3044), menu do Gerenciador de faturamentos (033.19 e 033.35).

## Decisões

| # | Assunto | Decisão aprovada |
|---|---|---|
| 1 | Tela | Página própria, com a lista dos itens e um item aberto por vez; funciona no celular |
| 2 | Cálculo | O serviço de tributação da API (`services/fiscal/tributacao`), com "Recalcular pelas regras" e comparação antes/depois |
| 3 | Nota própria autorizada, denegada ou cancelada | Só PIS e COFINS, gravados também nos itens |
| 4 | NF-e transmitida ou pendente na SEFAZ | Bloqueada até a resposta |
| 5 | Parcelas a receber | Refeitas só se nenhuma foi recebida, tem boleto ou está em remessa; senão nada é gravado |
| 6 | Entrada com contas a pagar | Avisa a diferença, sem mudar os títulos |
| 7 | Espelho | Mesma tela, sem parcelas, com aviso se o SPED do mês já foi gerado |
| 8 | XML do espelho | Pelo SysNF, sem assinar, reservar número nem consultar a SEFAZ |
| 9 | Impressão do espelho | DANFE em PDF com a faixa "ESPELHO - SEM VALOR FISCAL" |
| 10 | Permissões | 033.19 e 033.35 continuam; XML e impressão do espelho usam a 033.20 |

Entregas: 1ª, decisões 1 a 6 (este documento); 2ª, o espelho (7), aproveitando a correção que já existe em Contábil > Espelho fiscal; 3ª, XML e impressão (8 a 10).

## Primeira entrega

- API: `services/financeiro/tributos_nota/` (`campos.js` catálogo e regras de edição, `parcelas.js`, `index.js`) e `controllers/financeiro/faturamento_tributos.js`.

| Rota | O que faz |
|---|---|
| `GET /faturamentos/:id/tributos/edicao` | A nota para a tela, com os campos liberados e a `versao` |
| `POST /faturamentos/:id/tributos/calcular` | Bases e valores com o CST e as alíquotas digitados, sem gravar |
| `PUT /faturamentos/:id/tributos` | Grava; com `simular`, só o antes e depois |
| `POST /faturamentos/:id/tributos/recalcular` | Nota inteira pelas regras; grava só com `gravar` |

- Front: Mais ações > Alterar tributos, `financial/billings/taxes/:id`.

### Regras

- O cálculo devolve só os impostos que dependem do que mudou (`AFETA`); os demais ficam como estão na nota.
- Imposto alterado fica sem regra (`REGRA_* = 0`), como no desktop. "Recalcular pelas regras" volta a usar a regra.
- Os totais da nota são a soma dos itens só nos impostos alterados. O total da nota muda pela diferença de IPI, ICMS-ST e ICMS recolhido, e de FCP-ST, PIS e COFINS quando a regra do item os soma. Na nota autorizada ele não muda.
- A comparação faz a mesma gravação e desfaz a transação: mostra exatamente o que seria gravado.
- `versao`: a gravação responde 409 se a nota mudou depois de aberta.
- Complemento (transação tipo L ou H) tem só os totais digitados; tipo H, só ICMS.
- Recálculo pelas regras indisponível: nota autorizada, de complemento, com serviços ou com transação que não calcula tributos.
- O CFOP não muda aqui (ação própria, 033.15): se o CST mudar, a tela avisa para conferi-lo.
- Só avisos: cópia no espelho fiscal, crédito lançado pela transação e valor diferente de base × alíquota. Comissões já geradas não são refeitas.

### Defeitos do desktop que não foram copiados

- Na nota autorizada, o PIS e a COFINS mudavam só no cabeçalho, sem os itens.
- Nota sem produtos perdia o CFOP.
- A gravação não usava transação.
- Entrada com contas a pagar não avisava a diferença.
- Nota transmitida, ainda sem resposta da SEFAZ, podia ser alterada.

## Segunda entrega: espelho fiscal (decisão 7)

Fonte no desktop: `VENDAS/uAltTributosEspelho.pas` (Totaliza, l. 1159; gravação, l. 2233).

As mesmas quatro rotas, em `/faturamentos/:id/espelho/tributos`, e as mesmas funções de `services/financeiro/tributos_nota`, com `espelho: true` (tabelas `cad_nf_espelho`, `mvto_produtos_espelho` e `mvto_tributos_espelho`). No front, a mesma tela em `financial/billings/mirror_taxes/:id`, aberta pelo Mais ações do Gerenciador de faturamentos e por Contábil > Espelho fiscal > Ver.

| Assunto | No espelho |
|---|---|
| Permissão | 033.35; gravar o recálculo pelas regras exige também a 382.04, como no Contábil |
| Visibilidade | Empresas liberadas ao usuário, inclusive a nota que já saiu do faturamento |
| Parcelas, contas a pagar e crédito | Não mudam nem são conferidos |
| IBS/CBS | Não há cópia no espelho: não aparece |
| Nota cancelada | Não é alterada |
| NF-e própria autorizada ou denegada | PIS e COFINS e, nas entradas, os créditos |
| NF-e transmitida ou pendente | Não é barrada: o espelho não vai para a SEFAZ |
| SPED Fiscal do mês já gerado | Aviso ao abrir e na comparação; gravar responde 409 (`sped_gerado`) até vir `confirmar_sped` |
| Item sem a linha de tributos | 422: usar "Atualizar do faturamento", que copia a linha |
| Histórico | O mesmo da nota do espelho (`cad_nf_espelho`) |

CFOP, chave, transação e data de entrada continuam em Contábil > Espelho fiscal > Corrigir.

### ICMS-ST com ICMS a subtrair

`VALOR_SUBST` é gravado já sem o ICMS a subtrair, no faturamento e no espelho. A correção do Contábil (`espelho_fiscal_correcao.js`) descontava `VALOR_SUBTR` de novo ao refazer o total da nota; agora usa a mesma soma da nota.

## Terceira entrega: espelho da NF-e (decisões 8 a 10)

Fonte no desktop: `VENDAS/ConsNF.pas` (menuGerarEspelhoXMLClick, l. 3596; menuImprimirEspelhoNFeClick, l. 5833) e `VENDAS/NFe.pas` (imprimirEspelhoNFe, l. 481; GerarEspelhoXML, l. 994).

Aqui "espelho" é a **prévia da NF-e do próprio faturamento** (`cad_nf`), e não a cópia do espelho fiscal (`cad_nf_espelho`) da segunda entrega.

| Assunto | Como ficou |
|---|---|
| Rota | `GET /sysnf/nfe/:id/espelho?formato=pdf\|xml`, com o mesmo corpo da emissão (`nfe_payload.js`) |
| SysNF | `POST /api/v1/nfe/espelho`: não assina, não reserva o número, não grava, não usa o certificado e não chama a SEFAZ |
| XML | Sempre em homologação (`tpAmb` 2), com o nome real do destinatário |
| Impressão | DANFE com a faixa "ESPELHO - SEM VALOR FISCAL" em todas as páginas, sem chave nem código de barras |
| Situação da nota | Qualquer uma; só série própria, modelo 55 |
| Permissão | 033.20 |
| Histórico | A geração fica no histórico do faturamento |

Diferenças do desktop: ele assina o espelho com o certificado e consulta o serviço da SEFAZ antes de gerar; a impressão usa o ambiente da empresa. SysNF de versão anterior responde 409 (`sysnf_sem_espelho`): publicar o SysNF antes da API.
