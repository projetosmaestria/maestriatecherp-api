// Simulação das regras do CT-e: oito CT-e fictícios da empresa 1, com os impostos calculados pelas regras, para o Paraná e
// para outros estados (Regras de ICMS do CT-e > Simular). Rode depois de cte_cadastro.js.
// Reexecutável: os CT-e são achados pela série e pelo número (1301 a 1308).
const u = require('./util');

const CTES = [['PR', 1850, -2], ['SC', 2400, -3], ['PR', 960, -4], ['SP', 3120.5, -6], ['PR', 1430, -8], ['RS', 2780, -9], ['SP', 1990, -11], ['PR', 640, -12]];
const r2 = (v) => Math.round(v * 100) / 100;

async function gerar(ctx) {
  const T = u.T('principal', 'cad_cte');
  const [modelo] = (await u.existeTabela('principal', 'cad_cte')) ? await u.sql(`SELECT * FROM ${T} WHERE LIG_ID_FILIAL = 1 AND TRIBUTOS = 'S' AND CANCELADA <> 'S' AND NUMERO_CTE < 1301 ORDER BY ID_CTE LIMIT 1`) : [];
  if (!modelo) {
    ctx.avisos.push('Simulação das regras do CT-e: inclua antes um CT-e da empresa 1 calculado pelas regras.');
    return;
  }
  const regras = await u.sql(`SELECT ID, CST FROM ${u.T('principal', 'regra_icms_cte')} WHERE EMPRESA_ID = 1`);
  for (const [i, [uf, total, dias]] of CTES.entries()) {
    const NUMERO_CTE = 1301 + i;
    const dentro = uf === 'PR';
    const base = dentro ? total : r2(total * 0.8);
    const regra = regras.find((x) => String(x.CST).trim() === (dentro ? '00' : '20'));
    const dados = {
      NUMERO_CTE, UF_FIM: uf, DATA_EMISSAO: u.dia(dias), DATA_SAIDA_ENTRADA: u.dia(dias), COMPETENCIA: u.dia(dias).slice(0, 7).split('-').reverse().join('/'), TOTAL_PRESTACAO_SERVICO: total, TOTAL_RECEBER: total,
      REGRA_ICMS_CTE_ID: regra ? regra.ID : null, COD_CST: dentro ? 0 : 20, VALOR_BC_ICMS: base, ALIQ_ICMS: 12, PERC_REDUCAO_BC: dentro ? 0 : 20, VALOR_ICMS: r2(base * 0.12),
      BASE_PIS_COFINS: total, VALOR_PIS: r2(total * 0.0065), VALOR_COFINS: r2(total * 0.03),
    };
    const [ja] = await u.sql(`SELECT ID_CTE FROM ${T} WHERE LIG_ID_SERIE = ? AND NUMERO_CTE = ?`, [modelo.LIG_ID_SERIE, NUMERO_CTE]);
    if (ja) await u.sql(`UPDATE ${T} SET ? WHERE ID_CTE = ?`, [dados, ja.ID_CTE]);
    else {
      const { ID_CTE, ...resto } = modelo;
      await u.inserir('principal', 'cad_cte', [{ ...resto, ...dados }]);
    }
  }
  ctx.contagem['CT-e para a simulação das regras'] = CTES.length;
}

module.exports = { gerar };
