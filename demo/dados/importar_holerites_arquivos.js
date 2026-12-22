// Arquivos fictícios de folha nos três layouts da importação de holerites, usados pelos testes e pelos prints da wiki.
// Reproduzem as posições que o SAX desktop lê (FINANCEIRO/PlanilhaVencDesc.pas); nenhum dado é de cliente.
const XLSX = require('xlsx');

const planilha = (linhas, tipo = 'xlsx') => {
  const pasta = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(pasta, XLSX.utils.aoa_to_sheet(linhas), 'Folha');
  return XLSX.write(pasta, { type: 'buffer', bookType: tipo });
};
const linha = (celulas, tamanho = 26) => { const l = new Array(tamanho).fill(null); for (const [c, v] of Object.entries(celulas)) l[c] = v; return l; };
const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro', '13º Integral'];

/** empregados: [{ registro, nome, ctps, serie, eventos: [{ codigo, descricao, meses: { 6: 100, 13: 50 } }] }] */
function dominio(empregados, tipo) {
  const linhas = [linha({ 0: 'Empresa:', 4: 'Empresa de demonstração' }), []];
  for (const e of empregados) {
    linhas.push(linha({ 1: 'Empregado:', 8: `${e.registro}-${e.nome}`, 14: 'CTPS:', 15: e.ctps, 17: 'Série:', 18: e.serie }));
    linhas.push(linha(Object.fromEntries([[1, 'Código'], [3, 'Descrição'], ...MESES.map((m, i) => [7 + i, m])])));
    for (const v of e.eventos) linhas.push(linha({ 1: v.codigo, 3: v.descricao, ...Object.fromEntries(Object.entries(v.meses).map(([m, x]) => [6 + Number(m), x])) }));
    linhas.push(linha({ 3: 'Total' }));
  }
  return planilha(linhas, tipo);
}

/** pessoas: [{ codigo, nome, cpf, mes, ano, salario, base_irrf, eventos: [[codigo, descricao, 'V'|'D', valor em centavos]] }] */
function pholha(pessoas, tipo) {
  const linhas = [linha({ 0: 'EMPRESA', 10: 'COD_COLABORADOR', 11: 'NOME_COLABORADOR', 13: 'CPF', 14: 'MES', 15: 'ANO', 16: 'COD_EVENTO', 17: 'DESC_EVENTO', 18: 'TIPO', 20: 'VALOR', 21: 'SALARIO', 29: 'BASE_IRRF' }, 30)];
  for (const p of pessoas) {
    for (const [codigo, descricao, t, valor] of p.eventos) {
      linhas.push(linha({ 0: 1, 10: p.codigo, 11: p.nome, 13: p.cpf, 14: p.mes, 15: p.ano, 16: codigo, 17: descricao, 18: t, 20: valor, 21: p.salario, 29: p.base_irrf }, 30));
    }
  }
  return planilha(linhas, tipo);
}

/** pessoas: [{ cpf, codigo, nome, salario, vencimentos, descontos, liquido, competencia }], valores em centavos */
const questor = (pessoas) => Buffer.from(pessoas.map((p) => [p.cpf, p.codigo, p.nome, p.salario, p.vencimentos, p.descontos, p.liquido ?? p.vencimentos - p.descontos, 0, `0000001${p.competencia}`].join(',')).join('\r\n'), 'latin1');

module.exports = { planilha, linha, dominio, pholha, questor };
