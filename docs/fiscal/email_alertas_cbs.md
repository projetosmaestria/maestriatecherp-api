# E-mail dos alertas da CBS

Os alertas da CBS (Painel da CBS, `docs/fiscal/painel_cbs.md`) saem hoje só no sino: os críticos na hora e os de
atenção no resumo das 08:00. Esta entrega leva os mesmos alertas por e-mail. Decisões aprovadas em 22/12/2026, sem
chamado (melhoria interna).

## Decisões

| # | Decisão |
|---|---|
| 1 | Parâmetro da empresa **"Enviar os alertas da CBS por e-mail"** (S/N, padrão N), no bloco "Contábil: alertas da CBS" de Parâmetros da empresa. Nenhum cliente passa a receber sem pedir. |
| 2 | Recebe quem já recebe o sino de cada alerta (permissão da tela de origem, filiais liberadas) e tem e-mail no cadastro de colaboradores (`cad_vend.EMAIL`). Sem e-mail, só o sino. |
| 3 | Parâmetro **"E-mails adicionais para os alertas da CBS"**: até 5 endereços separados por `;` (ex.: contador externo), validados ao gravar. Recebem só o resumo diário, o crédito travado semanal e o fechamento do período; nunca os críticos individuais. |
| 4 | Cada pessoa liga ou desliga para si no Painel da CBS ("Receber os alertas por e-mail"); vem ligado quando a empresa liga o envio. |
| 5 | Vão por e-mail: os **críticos** na hora, um e-mail por ocorrência, com a mesma regra de não repetir do sino (credencial recusada, busca falhando, cancelada no SAX com débito, não emitida pelo SAX, DARF vencido); o **resumo diário das 08:00** num e-mail só por pessoa, quando houver novidade; o **crédito travado** semanal e o **fechamento do período**. |
| 6 | Não vão: "formato novo da Receita" (técnico: sino dos supervisores e Monitor da Xkey) e os avisos da validação da credencial. |
| 7 | Conteúdo: o texto do sino, com contagens e totais; sem lista de notas, chaves ou nomes de fornecedores. Rodapé com a ressalva "segundo a Receita". |
| 8 | Botão "Abrir no SAX Web" para o painel ou a tela filtrada pelo endereço público do SAX Web; sem endereço conhecido no servidor, sem link, com o caminho do menu escrito. |
| 9 | Servidor de envio: a conta de notas e documentos da empresa (a da NF-e, `HOST_EMAIL`...); sem ela, a do financeiro (`utils/email_financeiro.js`); sem nenhuma, não sai e quem configura recebe um aviso no sino com o caminho (Parâmetros > Empresas > E-mail de envio). Com várias filiais na raiz, a primeira filial da raiz com servidor configurado. |
| 10 | Uma tentativa por e-mail, sem fila de reenvio. Falha no log e **um** aviso por dia no sino de quem configura, com o motivo. |
| 11 | "Enviar um e-mail de teste para mim" no Painel da CBS. |
| 12 | Cada envio (para quem, qual alerta, se saiu) fica registrado junto do aviso do sino, com a marca de "enviado por e-mail", sem tabela nova de histórico. |
| 13 | Banco: os dois parâmetros em `empresa_parametros` (como os demais da CBS); a escolha de cada pessoa numa tabela pequena por colaborador. Script com versão do desktop; nenhum impacto no desktop. |
| 14 | Sem permissão nova: parâmetros na gravação de Parâmetros da empresa (315.03); botão pessoal e teste na consulta do Painel da CBS (1064.01). |
| 15 | O e-mail interno do Monitor da CBS (equipe da Xkey) continua separado. |
| 16 | Entrega: simulador/demo (envio para uma caixa de teste local, nunca para endereço real), testes, Swagger, posts do Painel da CBS (10536) e dos Parâmetros da empresa (3727) revisados, novidade, catálogo de parâmetros e artefato. |

Fica para depois: WhatsApp/XKEYchat como canal e a escolha por tipo de alerta.

## Implementação

- **Módulo único** `services/fiscal/painel_cbs/email.js`. Todo alerta que vai por e-mail passa por `email.avisar(usuarios,
  aviso, { alerta, base, filial, email })`, que cria o aviso do sino como antes e, só para os avisos criados, manda o
  e-mail. Como o e-mail só sai quando o sino sai, vale a mesma regra de não repetir de cada alerta.
- **Onde cada alerta foi ligado** (`alerta`):
  - `CREDENCIAL`: `painel_cbs/credencial.js` `registrarRecusa` (um por recusa);
  - `BUSCA`: `avisarQuemConsulta` de `debito_cbs/avisos.js`, `credito_ibscbs/avisos.js` e `pagamento_cbs/avisos.js`
    (busca automática que falhou, chamada pelos `cron.js` e pelos `receita.js`, e busca parada há mais de 6 dias);
  - `DEBITOS`: `debito_cbs/avisos.js` `alertasDaBusca` (cancelada no SAX com débito, não emitida pelo SAX);
  - `DARF_VENCIDO`: `darf_cbs/conferencia.js` `avisar`;
  - `RESUMO`: `painel_cbs/alertas.js` `resumo` (`email.aoCriarAviso`, com só as empresas com o envio ligado) e
    `email.resumoAdicionais` na rotina das 08:00 (`rodadaManha`) para os e-mails adicionais;
  - `TRAVADO` e `FECHAMENTO`: `painel_cbs/alertas.js` `creditoTravado` e `fechamento`, mais `email.adicionais`
    (o travado vai sem o nome do maior fornecedor).
  - Não vão: formato novo da Receita, validação e validade da credencial, avisos de buscas manuais a quem pediu.
- **Quem recebe**: os usuários do aviso do sino com e-mail em `cad_vend.EMAIL` (o primeiro válido), sem
  `cbs_alerta_email_usuario.RECEBER = 'N'` e com alguma filial do alerta (a filial, as da raiz ou, sem as duas, todas)
  liberada a ele e com `cbs_alerta_email = 'S'`.
- **Servidor**: conta de notas e documentos (`orcamento_email.contaEmpresa(f).nfe`) da primeira filial da raiz que a
  tiver; sem nenhuma, a do financeiro (`email_financeiro.smtpFinanceiro`) da primeira que a tiver.
- **Link**: `SAXWEB_URL_PUBLICA` (por empresa: `EMPRESA_<PREFIXO>_SAXWEB_URL_PUBLICA`); sem ela, o caminho do menu.
- **Registro**: `avisoslog.EMAIL_SITUACAO` (`ENVIADO`/`FALHOU`), `EMAIL_PARA`, `EMAIL_EM` e `EMAIL_ERRO`; os e-mails
  adicionais (sem aviso no sino) ficam só no log da API. Falha ou falta de servidor: um aviso por dia no sino de quem
  tem 315.03 e dos supervisores (controle em `cbs_alerta_resumo`, usuário 0, motivo `EMAIL_FALHA:<data>`).
- **Rotas**: `GET /painel_cbs` devolve `email: { empresa_ligado, receber, meu_email, sem_script }`; `PUT
  /painel_cbs/email { receber }` e `POST /painel_cbs/email/teste` (1064.01; 409 sem o script, 422 sem e-mail ou sem
  servidor, 502 quando o servidor recusa).
- **Banco**: `scripts_banco/script_email_alertas_cbs.sql` (versão do desktop em `versao_sax/`). Sem ele, tudo segue no
  sino e as rotas novas respondem 409.
- **Testes**: `test/fiscal/email_alertas_cbs.test.js` e `test/fiscal/parametro_email_alertas_cbs.test.js`.
