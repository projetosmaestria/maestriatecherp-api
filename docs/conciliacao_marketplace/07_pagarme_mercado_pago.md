# Conciliação marketplace — Pagar.me e Mercado Pago pela API (23/12/2026)

Sem chamado: refatoração (itens "Integrações > Pagar.me" e "Integrações > Mercado Pago" do Financeiro do desktop).

**Situação:** API, tela e simulador prontos e testados contra o simulador. **Não testado nos serviços de verdade**: falta a conta
de um cliente para homologar. O que está marcado "a confirmar" depende disso.

## 1. Decisões (23/12/2026)

1. São tipos de conta da Conciliação marketplace (mesmo motor de baixa, vínculo, lotes e estorno). Sem tela nova.
2. A configuração fica em Contas e parâmetros; os cartões da Loja de integrações levam até lá.
3. A empresa cola a chave (Pagar.me: chave secreta; Mercado Pago: access token). Fica criptografada e nunca volta na resposta. O
   endereço da API é fixo e a public key não é pedida.
4. Se a empresa tem credencial no desktop, a tela oferece usá-la. As tabelas antigas só são lidas.
5. Pagar.me: recebíveis pagos (`/payables`); a cobrança (`/charges/{id}`) só para o código do pedido.
6. Mercado Pago: relatório de liberações pela API, com a importação do arquivo como alternativa.
7. Baixa como a do Mercado Livre: título pelo bruto na data da liberação e cada tarifa em título a pagar já baixado.
8. Venda parcelada: cada parcela recebida baixa a dela. Título único para várias parcelas fica em "Diferença de valor", sem baixa
   parcial.
9. Estorno e chargeback aparecem como devolução e não desfazem a baixa.
10. Recebimento sem pedido no SAX fica pendente (vincular, avulso ou ignorar).
11. Busca por período, sem duplicar; rotina diária opcional, desligada por padrão.
12. Permissões atuais (465.01 a 465.04).
13. O desktop não muda. Os defeitos dele estão na seção 6.
14. Testes só com o simulador; as chamadas reais ficam travadas no servidor até haver conta para homologar.

## 2. Como funciona (`services/marketplace/gateways/`)

| Arquivo | O que faz |
|---|---|
| `config.js` | plataformas `PAGAR.ME` (até 92 dias por busca) e `MERCADO_PAGO` (até 31), endereços e travas |
| `cliente.js` | chamadas HTTP e mensagens de erro (`ErroGateway`) |
| `conexao.js` | confere a chave no serviço, escolhe o recebedor, grava cifrado em `marketplace_conta` |
| `conversao.js` | recebíveis e relatório → movimentos |
| `index.js` | `sincronizar()`: busca em etapas de 25 s |
| `cron.js` | busca diária às 06:45, 7 dias até ontem |

- **Conectar** (`POST /conciliacao_marketplace/contas/conectar_chave`, 465.04): conta do Pagar.me com mais de um recebedor responde
  409 com `detalhes.codigo = "recebedores"` e a lista; a tela pede a escolha e envia de novo com `recebedor`. No Mercado Pago, a
  conexão também configura as colunas do relatório de liberações da conta. Conectar de novo a mesma conta troca a chave.
- **Credencial do desktop** (`GET /contas/credencial_desktop?empresa&plataforma`): responde só `{ existe }`.
- **Buscar** (`POST /contas/:id/sincronizar`, 465.02): `incompleto: true` pede outra chamada com o mesmo período e o `continuar`
  devolvido. A tela faz isso sozinha (o front tem limite de 60 s por chamada).
- **Mesma carteira:** a conta do Mercado Pago é a mesma do Mercado Livre. O número ativo numa das duas é recusado na outra (409),
  para as vendas não serem conciliadas duas vezes.
- Chave recusada pelo serviço deixa a conta na situação `R`, até informarem outra.

## 3. Dos serviços aos movimentos

**Pagar.me.** Um movimento por recebível pago: bruto, tarifa (com a cobertura antifraude) e taxa de antecipação (coluna do
parcelamento). O grupo é o código da cobrança. Na venda parcelada leva as parcelas recebidas juntas no dia: `LV-2002|1-1/3`. Os
saques não vêm nos recebíveis: lance a transferência para o banco no SAX. A conferência da comissão (`comissoes.js`) não vale
para as duas plataformas: a venda é da loja própria, sem comissão de marketplace no pedido. `created_since` vai sempre (3 anos atrás): sem ele o
Pagar.me só olha 6 meses e as últimas parcelas das vendas longas sumiriam.

**Mercado Pago.** O mesmo relatório do Mercado Livre, pelo leitor de `mercado_livre/`. O pedido é a referência externa. Se já
existe um relatório pronto do mesmo período, ele é aproveitado; senão é pedido um novo, que leva alguns minutos.

## 4. Configuração do servidor

| Variável | Para que serve |
|---|---|
| `MARKETPLACE_CHAVE_CRIPTOGRAFIA` | a mesma das outras contas; sem ela não há conexão |
| `PAGARME_LIBERADO`, `MERCADO_PAGO_LIBERADO` | `S` permite as chamadas reais |
| `PAGARME_AGENDADO`, `MERCADO_PAGO_AGENDADO` | `S` liga a busca diária |
| `PAGARME_API_URL`, `MERCADO_PAGO_API_URL` | só para o simulador em localhost |

Sem mudança de banco.

## 5. A confirmar com uma conta real

- Se o código da cobrança do Pagar.me é o número do pedido gravado no SAX (é o que o desktop usa).
- O período máximo do relatório do Mercado Pago, que não está documentado (adotado: 31 dias).
- As colunas do relatório depois da configuração pela API.

## 6. Defeitos do desktop encontrados no levantamento

- **Pagar.me:** a empresa 6 está fixa no código; a situação da cobrança não é conferida (pendente e recusada entram como
  recebidas); a tarifa entra zerada.
- **Mercado Pago:** pagamento sem pedido é descartado sem aviso; a tela lê a empresa pelo código errado (compara `EMPRESA_ID` com o
  `ID` do registro).
- **Nos dois:** toda venda é tratada como parcela 1; dois pagamentos do mesmo pedido se sobrescrevem; a credencial fica em texto.

## 7. Como testar no demo

1. `node demo/gateways_simulado.js 3097` e, na API demo, as duas `*_API_URL` do `.env.example` e a chave de criptografia de teste.
2. `node demo/dados/conciliacao_gateways.js` cria os pedidos `LV-...` (`--limpar` apaga).
3. Contas e parâmetros > Conectar conta, com `sk_simulador_loja`, `sk_simulador_dois` (dois recebedores) ou
   `APP_USR-simulador-loja`.

Casos: à vista, parcelada com um título por parcela, antecipada, parcelada com um título só, estornada, sem pedido, contestada e com
diferença de valor. Testes: `test/marketplace/gateways.test.js`.
