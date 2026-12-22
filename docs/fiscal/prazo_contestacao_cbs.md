# Prazo para ajustar (contestar) a apuração assistida da CBS

Pendência da etapa 4 (Painel da CBS, `docs/fiscal/painel_cbs.md`, decisão 13): o padrão do "Dia do aviso de fechamento
do período" (dia 10) foi escolhido sem fonte. Decisões aprovadas em 22/12/2026 (sem chamado, melhoria interna): só ato
oficial, com trecho literal; o contador valida; nada muda no SAX antes da validação.

**Situação:** levantamento feito em 22/12/2026; **aguardando a validação do contador** (seção "Perguntas").

## Fontes (baixadas dos endereços oficiais em 22/12/2026)

| Fonte | Endereço |
|---|---|
| Decreto 12.955/2026 (Regulamento da CBS), texto compilado no Planalto, com as alterações do Decreto 13.194/2026 | https://www.planalto.gov.br/ccivil_03/_ato2023-2026/2026/decreto/d12955.htm |
| Decreto 12.955/2026, publicação original (DOU de 30/04/2026, Seção 1), portal da Câmara | https://www2.camara.leg.br/legin/fed/decret/2026/decreto-12955-29-abril-2026-799019-publicacaooriginal-179077-pe.html |
| Lei Complementar 214/2025, texto compilado no Planalto | https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp214.htm |

## O que o texto oficial diz

**Quando a Receita apresenta a apuração assistida** — Decreto 12.955/2026, art. 46:

> "I - até o dia vinte do mês seguinte ao do período de apuração, para os sujeitos passivos obrigados à entrega da
> Declaração de Regimes Específicos - DeRE [...]; e II - até o dia quinze do mês seguinte ao do período de apuração,
> para os demais sujeitos passivos."

**Até quando a empresa pode ajustar** — art. 46, § 2º e § 3º:

> "§ 2º Apresentada a apuração assistida pela RFB, a apuração de que trata o art. 44 somente poderá ser realizada
> mediante ajustes positivos e negativos na apuração assistida [...], que será de uso obrigatório pelo contribuinte."
>
> "§ 3º Os ajustes a que se refere o § 2º poderão ser realizados até o último dia útil do mês seguinte ao do período de
> apuração."

**Silêncio** — art. 46, § 7º (na LC 214/2025, art. 46, § 4º, com o prazo "para conclusão da apuração de que trata o
inciso I do caput do art. 44"):

> "§ 7º Na ausência de manifestação do contribuinte sobre a apuração assistida até o prazo previsto no § 3º,
> presume-se correto o saldo apurado e considera-se constituído o crédito tributário."

**Confirmar ou ajustar** — art. 46, § 6º: "caso o contribuinte a confirme ou nela realize ajustes, implica confissão de
dívida e constitui o crédito tributário". § 9º: não afasta o lançamento de ofício de diferenças verificadas depois.

**Pagamento e último dia útil** — art. 45 (redação do parágrafo único dada pelo Decreto 13.194/2026):

> "Art. 45. O saldo a recolher apurado nos termos do art. 44 deverá ser pago até o último dia útil do mês seguinte ao
> do período de apuração. Parágrafo único. A aferição do último dia útil a que se refere o caput será efetuada conforme o
> calendário vigente no local do domicílio do estabelecimento matriz, considerados os feriados nacionais, estaduais,
> distritais e municipais, bem como os dias sem expediente bancário."

**Ajustes por documento fiscal** — art. 44, § 1º: "O contribuinte poderá realizar ajustes positivos ou negativos no
saldo apurado na forma do caput mediante a emissão de documento fiscal."

**2026** — art. 464: "Fica dispensado o recolhimento da CBS relativa aos fatos geradores ocorridos entre 1º de janeiro
e 31 de dezembro de 2026 em relação aos sujeitos passivos que: I - cumprirem as obrigações acessórias [...]"; § 1º:
"a apuração da CBS, em 2026, será realizada em caráter meramente informativo, desde que cumpridas as obrigações
acessórias previstas na legislação."

**Débito e crédito** — art. 44: o saldo é um só por período e "corresponderá à diferença entre os valores: [...]
I - dos débitos [...] e II - dos créditos apropriados no mesmo período".

Todas as citações acima foram conferidas contra o texto baixado (Decreto 12.955/2026 compilado e LC 214/2025
compilada, Planalto, 22/12/2026).

## Leitura proposta (a validar)

1. O prazo para ajustar a apuração assistida de um período é o **último dia útil do mês seguinte** ao período, o mesmo
   do pagamento; não é um dia fixo do mês.
2. A apuração assistida fica disponível até o dia 15 do mês seguinte (dia 20 para quem entrega a DeRE): a janela
   para conferir vai da disponibilização até o último dia útil.
3. Sem manifestação até o prazo, o saldo apurado pela Receita vale como correto.
4. Em 2026 a apuração é informativa e sem recolhimento (com as obrigações acessórias cumpridas).
5. Débito e crédito entram no mesmo saldo e no mesmo prazo.

## Perguntas ao contador

1. A leitura 1 está certa (ajustes até o último dia útil do mês seguinte)?
2. O "último dia útil" do prazo de **ajuste** (art. 46, § 3º) segue o mesmo calendário do art. 45, parágrafo único
   (município da matriz, feriados estaduais e municipais e dias sem expediente bancário)? O texto diz isso só para o
   pagamento.
3. Os textos falam em "ajustes" e "manifestação"; não acharam um procedimento de "contestação" à parte. Depois do prazo,
   existe outro caminho (retificação, pedido de revisão) além do lançamento de ofício do § 9º?
4. Na prática, o ajuste é feito no próprio portal da apuração assistida ou exige emitir documento fiscal (art. 44,
   § 1º)?
5. Em 2026, sem recolhimento, há algum efeito em não ajustar no prazo, ou o aviso serve só de treino?
6. Algum cliente nosso é obrigado à DeRE (prazo da Receita no dia 20)?

## Efeito no SAX depois da validação (decisões 6 a 9)

- Pela leitura proposta o prazo **não é dia fixo**: vale a decisão 7. O parâmetro "Dia do aviso de fechamento do
  período" passa a "Avisar quantos dias úteis antes do prazo" (padrão 3), e o SAX calcula, para cada período, o último
  dia útil do mês seguinte, com os feriados nacionais (`services/financeiro/remessa_pagamento/dias_uteis.js`) e, se a
  resposta 2 for sim, os feriados cadastrados da matriz (Financeiro > Cadastros > Feriados).
- Painel da CBS: "Prazo para ajustar: dd/mm (faltam N dias úteis)" nos períodos com pendência; "Crítico" nos últimos 3
  dias úteis.
- 2026: o aviso diz "período de teste: sem efeito de cobrança" (decisão 9).
