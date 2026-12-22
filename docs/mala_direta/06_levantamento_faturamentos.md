# Mala direta de faturamentos — levantamento do desktop e decisões do SAX Web

Tela do desktop: `TForm_EtiqFatur` (Utilitários > Etiquetas > Faturamentos), permissão **112.01** (Acessar), na aba Venda e
Faturamento.

No SAX Web:

- API: `GET /mala_direta/faturamentos` (notas) e `/opcoes` (services/mala_direta/faturamentos/);
- etiquetas: `POST /etiquetas/gerar` com a origem **FATURAMENTO**, a mesma da listagem de faturamentos (até 500 notas por vez), com
  os modelos prontos dos Correios e do DANFE simplificado e os do cliente;
- tela: Parâmetros > Mala direta de faturamentos (`param/mailing_invoices`), no saxweb3.0.

As partes comuns às malas diretas ficam em services/mala_direta/comum.js (filtros, limites), services/mala_direta/banco.js (consulta) e
controllers/mala_direta/base.js (permissão e erros). No saxweb3.0: app/Controllers/Param/Mailing_base.php (página e exportação) e
public/dist/js/helpers/mala_direta/ (filtros, grid e página).

## 1. O que o desktop faz

| Parte | Desktop |
|---|---|
| Filtros | empresa, emissão, vencimento, transação, série, cidade (igual ou diferente), vendedor, transportadora, expedição, etiqueta impressa, DANFE simplificado impresso, etiqueta de marketplace e dos Correios |
| Padrão | emissão de hoje |
| Lista | empresa, série, número, emissão, vencimento, cliente, total, o que já foi impresso e as cópias (volumes da nota ou 1) |
| Impressão | etiqueta de envio pela configuração da impressora, DANFE simplificado e as etiquetas das integrações |

As variáveis da origem FATURAMENTO já existiam (services/etiquetas/variaveis.js) e não mudaram.

## 2. Diferenças intencionais (bugs do desktop corrigidos)

1. **Uma linha por nota**: marketplace, rastreamento e primeira parcela por subconsulta (os JOINs do desktop repetiam a nota com mais de
   um rastreamento).
2. **Etiqueta de marketplace** pela tabela etiqueta_nf_plug4market (o filtro do desktop usava uma coluna que não existe).
3. **Nota de fornecedor** (devolução) com o nome e a cidade do fornecedor (o desktop buscava o código em clientes).
4. **Um recorte é obrigatório**: período de emissão ou de vencimento, expedição ou busca. Não lista todas as notas de uma vez.
5. **Só as empresas liberadas** ao usuário.
6. **Volumes e cópias separados**: os volumes valem para os modelos de uma etiqueta por volume; as cópias, para todos.
7. **DANFE simplificado impresso** (cad_nf.DANFE_SIMPLIFICADA_IMPRESSA) é marcado quando o PDF é gerado, não na simulação.
8. Consultas parametrizadas.

## 3. Fora do escopo

- Etiquetas emitidas pelas integrações (marketplace, Correios, ViPP, Loggi, Precode): continuam nas telas delas. Aqui a lista só mostra e
  filtra o que já foi impresso.
- Impressão direta em impressora térmica ou matricial (portas, colunas e comandos da impressora): no SAX Web sai em PDF.

## 4. Desempenho

- Só com o vencimento, as notas são achadas antes pelas parcelas e pelas notas sem parcela (UNION), cada parte com o seu índice.
- A listagem tem dois passos: os códigos (com os filtros e a ordem) e depois os dados da grid só dessas notas, até 5.000.
