// CT-e em lote a partir das notas (Consulta CT-e > Gerar de notas): dez NF-e de saída autorizadas da empresa 1, de hoje e de
// ontem, com o que a conferência precisa mostrar: duas para o mesmo cliente (juntar), frete por conta do remetente, do
// destinatário e de terceiros, outra UF, peso na nota, tonelada e uma unidade que o CT-e não aceita (SC). A transportadora é a
// empresa 2. Copia uma nota autorizada, mudando o cabeçalho e um item. Rode depois de cte_cadastro.js.
// Reexecutável: as notas são achadas pelo número (as que já existem voltam para as datas de hoje e de ontem, sem mudar o resto).
const u = require('./util');

const PRIMEIRA = 71501;
//       dia  cliente frete produto unidade quantidade total   peso bruto
const NOTAS = [
  [0, 2, 'C', 1, 'KG', 2500, 1890, 0], [0, 2, 'C', 6, 'KG', 1800, 640.5, 0], [0, 9, 'F', 14, 'UN', 40, 7960, 0], [0, 14, 'F', 130, 'UN', 24, 5736, 312.5],
  [0, 19, 'C', 2, 'SC', 80, 1512, 0], [0, 22, 'T', 37, 'UN', 60, 4794, 0], [-1, 9018, 'C', 37, 'KG', 3200, 9870.4, 0], [-1, 24, 'C', 37, 'TON', 4.2, 12460, 0],
  [-1, 7, 'C', 3, 'KG', 1200, 2388, 0], [-1, 9001, 'F', 14, 'UN', 120, 23880, 460],
];

const digito = (base) => {
  let soma = 0;
  for (let i = base.length - 1, peso = 2; i >= 0; i--, peso = peso === 9 ? 2 : peso + 1) soma += Number(base[i]) * peso;
  return soma % 11 < 2 ? 0 : 11 - (soma % 11);
};

/** INSERT copiando uma linha, com ajustes. */
async function copiar(tabela, codigo, ajustes) {
  const T = u.T('principal', tabela);
  const fixas = (await u.sql(`SHOW COLUMNS FROM ${T}`)).filter((c) => !/auto_increment/.test(c.Extra) && !(c.Field in ajustes)).map((c) => '`' + c.Field + '`');
  const campos = Object.keys(ajustes);
  return (await u.sql(`INSERT INTO ${T} (${campos.map((c) => '`' + c + '`').join(',')}, ${fixas.join(',')}) SELECT ${campos.map(() => '?').join(',')}, ${fixas.join(',')} FROM ${T} WHERE CODIGO = ?`,
    [...campos.map((c) => ajustes[c]), codigo])).insertId;
}

async function gerar(ctx) {
  const nf = u.T('principal', 'cad_nf');
  const itens = u.T('principal', 'mvto_produtos');
  // A empresa 1, remetente das notas, precisa estar em Clientes com a cidade
  await u.sql(`UPDATE ${u.T('publico', 'cad_clie')} SET CONTRIB = 'S', FORMA_PAGAMENTO_PADRAO_ID = 2, TIPO_RECEBIMENTO_PADRAO_ID = 2 WHERE CPF = '11.222.333/0001-81'`);
  const [modelo] = await u.sql(`SELECT n.CODIGO nota, m.CODIGO item, n.SERIE serie, e.CNPJ cnpj FROM ${nf} n JOIN ${itens} m ON m.CHAVE_MVTO = n.CODIGO JOIN ${u.T('principal', 'empresas')} e ON e.FILIAL = n.FILIAL
    WHERE n.FILIAL = 1 AND n.TRANSACAO = 1 AND n.SITUACAO_NFE = 'A' AND n.CLI_FOR = 'C' AND SUBSTRING(n.CHAVE_NFE, 21, 2) = '55' ORDER BY n.CODIGO DESC LIMIT 1`);
  if (!modelo) { ctx.avisos.push('CT-e em lote: nenhuma NF-e autorizada da empresa 1 para copiar.'); return; }
  for (const [i, [dias, CODIGO_CLI_FOR, FRETE, PRODUTO, UNIDADE, QUANTIDADE, TOTAL, PESO_BRUTO]] of NOTAS.entries()) {
    const NUMERO_NF = PRIMEIRA + i;
    const data = u.dia(dias);
    const datas = { DATA_EMISSAO: data, DATA_SAIDA_ENTRADA: data };
    const [ja] = await u.sql(`SELECT CODIGO FROM ${nf} WHERE FILIAL = 1 AND NUMERO_NF = ?`, [NUMERO_NF]);
    if (ja) { await u.sql(`UPDATE ${nf} SET ? WHERE CODIGO = ?`, [datas, ja.CODIGO]); continue; }
    const base = `41${data.slice(2, 4)}${data.slice(5, 7)}${String(modelo.cnpj).replace(/\D/g, '')}55001${String(NUMERO_NF).padStart(9, '0')}1${String(38200000 + i * 137)}`;
    const nota = await copiar('cad_nf', modelo.nota, {
      ...datas, NUMERO_NF, CODIGO_CLI_FOR, FRETE, CHAVE_NFE: base + digito(base), TOTAL_NF: TOTAL, TOTAL_PRODUTOS: TOTAL, PESO_BRUTO, PESO_LIQUIDO: 0, QUANTIDADE: 0, VEICULO: 0, PEDIDO: 0,
    });
    await copiar('mvto_produtos', modelo.item, { CHAVE_MVTO: nota, PRODUTO, UNIDADE, QUANTIDADE, VALOR_UNITARIO: Math.round((TOTAL / QUANTIDADE) * 10000) / 10000, TOTAL });
  }
  ctx.contagem['CT-e em lote (notas de saída)'] = NOTAS.length;
}

module.exports = { gerar };
