// Importar holerites (prints da wiki e testes de tela): sistemas de folha DOMINIO, PHOLHA e QUESTOR, vencimentos/descontos
// com as referências de cada sistema e holerites que já existem na competência (importado antes, digitado e com pagamento).
// Os colaboradores são os fictícios do demo. Reexecutável: apaga só os holerites destes colaboradores nas competências usadas.
//
// Os arquivos de folha para enviar pela tela: `node demo/dados/importar_holerites.js <pasta>` grava em <pasta>
// folha-pholha.xlsx, folha-pholha-codigo-novo.xlsx, folha-dominio.xls e folha-questor.fun (competência: mês passado).
const fs = require('fs');
const path = require('path');
const u = require('./util');
const arquivos = require('./importar_holerites_arquivos');

const T = u.T;
const fin = (t) => T('financeiro', t);
/** Mês passado: { mes, ano, texto: 'MM/AAAA' } */
const COMP = (() => { const [a, m] = u.dia(0).split('-').map(Number); const mes = m === 1 ? 12 : m - 1; const ano = m === 1 ? a - 1 : a; return { mes, ano, texto: `${String(mes).padStart(2, '0')}/${ano}` }; })();
const DECIMO = `12/${COMP.ano}`;

// [descrição, V/D, código no Domínio, código no Pholha, código no Questor]
const EVENTOS = [
  ['Salário mensal', 'V', '1', '1', null], ['Horas extras 50%', 'V', '25', '25', null], ['Adicional noturno', 'V', '31', '31', null],
  ['INSS sobre salário', 'D', '903', '903', null], ['IRRF sobre salário', 'D', '904', '904', null], ['Vale-transporte', 'D', '48', '48', null],
  ['Adiantamento de salário', 'D', '981', '981', null], ['13º salário integral', 'V', '12', '12', null],
  ['Total de vencimentos (Questor)', 'V', null, null, 'VENC'], ['Total de descontos (Questor)', 'D', null, null, 'DESC'],
];
const FUNCIONARIOS = [2, 3, 4, 5, 6, 7, 8, 9, 10];
const SALARIOS = { 2: 2850, 3: 4200, 4: 3980, 5: 3100, 6: 2640, 7: 2450, 8: 2980, 9: 3350, 10: 2720 };

async function garantir(tabela, chave, dados) {
  const cond = Object.keys(chave).map((c) => `${c} = ?`).join(' AND ');
  const [achado] = await u.sql(`SELECT * FROM ${fin(tabela)} WHERE ${cond} LIMIT 1`, Object.values(chave));
  if (achado) return achado.CODIGO || achado.ID;
  return u.inserir('financeiro', tabela, [{ ...chave, ...dados }]);
}

async function gerar(ctx = { contagem: {} }) {
  const sistemas = {};
  for (const nome of ['DOMINIO', 'PHOLHA', 'QUESTOR']) sistemas[nome] = await garantir('sistema_folha', { DESCRICAO: nome }, {});
  const evento = {};
  for (const [descricao, tipo, dominio, pholha, questor] of EVENTOS) {
    evento[descricao] = await garantir('cad_venc_desc', { DESCRICAO: descricao, VENC_DESC: tipo }, { REFERENCIA: dominio || questor });
    for (const [sistema, codigo] of [['DOMINIO', dominio], ['PHOLHA', pholha], ['QUESTOR', questor]]) {
      if (codigo) await garantir('itens_planilhaholerit', { VENC_DESC_ID: evento[descricao], SISTEMA_FOLHA_ID: sistemas[sistema], CODIGO: codigo }, { DESCRICAO: descricao });
    }
  }
  // Código que a tela mostra como "sem ligação": a ligação feita num teste anterior sai
  await u.sql(`DELETE FROM ${fin('itens_planilhaholerit')} WHERE CODIGO = '215'`);

  const antigos = (await u.sql(`SELECT CODIGO c FROM ${fin('holerites')} WHERE LIG_ID_FUNC IN (?) AND COMPETENCIA IN (?)`, [FUNCIONARIOS, [COMP.texto, DECIMO]])).map((x) => x.c);
  if (antigos.length) {
    await u.sql(`DELETE FROM ${fin('itens_holerite')} WHERE LIG_ID_HOLERITE IN (?)`, [antigos]);
    await u.sql(`DELETE FROM ${fin('holerites')} WHERE CODIGO IN (?)`, [antigos]);
  }
  const holerite = async (funcionario, observacao, titulo = 0) => {
    const salario = SALARIOS[funcionario];
    const inss = Math.round(salario * 9) / 100;
    const codigo = await u.inserir('financeiro', 'holerites', [{ LIG_ID_FUNC: funcionario, DATA_CADASTRO: u.dia(-5), COMPETENCIA: COMP.texto, SAL_BASE: salario, INSS: 0, FGTS: 0, FGTS_MES: 0, BASE_IRRF: 0, VALOR_IRRF: 0, FAIXA_IRRF: 0, TOTAL_VENC: salario, TOTAL_DESC: inss, LIG_ID_PAGAR: titulo, OBSERVACAO: observacao }]);
    await u.inserir('financeiro', 'itens_holerite', [
      { LIG_ID_HOLERITE: codigo, ITEM: 1, COD_VENC_DESC: evento['Salário mensal'], VENCIMENTO: salario, DESCONTO: 0 },
      { LIG_ID_HOLERITE: codigo, ITEM: 2, COD_VENC_DESC: evento['INSS sobre salário'], VENCIMENTO: 0, DESCONTO: inss },
    ]);
  };
  await holerite(4, `Importação da Planilha folha-previa.xlsx (PHOLHA, ${COMP.texto}) em ${u.dia(-5).split('-').reverse().join('/')} 09:12:00`);
  await holerite(5, 'Digitado com o acerto de horas');
  await u.sql(`DELETE FROM ${fin('ct_pagar')} WHERE DOCUMENTO = 'HOL-DEMO-6'`);
  const [fornecedor] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} WHERE ATIVO = 'S' ORDER BY CODIGO LIMIT 1`);
  const titulo = u.idDe(await u.api('POST', '/contas_pagar/', {
    filial: 1, fornecedor: fornecedor.c, documento: 'HOL-DEMO-6', parcela: 1, valor: 2402.4, vencimento: u.dia(5), tipo_pagamento: 2, plano_financeiro: 1, centro_custo: 1, depart: 1,
    competencia: COMP.texto, historico: 'Pagamento de holerite', vendedor: 4,
  }));
  await holerite(6, `Importação da Planilha folha-previa.xlsx (PHOLHA, ${COMP.texto}) em ${u.dia(-5).split('-').reverse().join('/')} 09:12:00`, titulo);
  ctx.contagem.importar_holerites = `3 sistemas de folha, ${EVENTOS.length} vencimentos/descontos e 3 holerites em ${COMP.texto}`;
}

/** Grava os arquivos de folha fictícios, com o CPF, o registro e a CTPS dos colaboradores do demo. */
async function gravarArquivos(pasta) {
  const linhas = await u.sql(`SELECT CODIGO, NOME, CPF, NUM_REGISTRO, CTPS_NUM, CTPS_SERIE FROM ${T('publico', 'cad_vend')} WHERE CODIGO IN (?) ORDER BY NOME`, [FUNCIONARIOS]);
  const c = (v) => Math.round(v * 100);
  const eventosDe = (codigo) => {
    const s = SALARIOS[codigo];
    const extras = codigo % 3 === 0 ? s * 0.062 : 0;
    return [['1', 'SALARIO MENSAL', 'V', c(s)], ...(extras ? [['25', 'HORAS EXTRAS 50%', 'V', c(extras)]] : []), ['903', 'INSS SOBRE SALARIO', 'D', c(s * 0.09)],
      ...(s > 3300 ? [['904', 'IRRF SOBRE SALARIO', 'D', c(s * 0.031)]] : []), ['48', 'VALE-TRANSPORTE', 'D', c(s * 0.06)]];
  };
  const pessoa = (l) => ({ codigo: l.CODIGO, nome: l.NOME.toUpperCase(), cpf: l.CPF.replace(/\D/g, ''), mes: COMP.mes, ano: COMP.ano, salario: c(SALARIOS[l.CODIGO]), base_irrf: c(SALARIOS[l.CODIGO] * 0.91), eventos: eventosDe(l.CODIGO) });
  // Um funcionário com o nome abreviado e outro CPF (sugestão) e um que não está no cadastro
  const pessoas = linhas.map(pessoa).map((p) => (p.codigo === 7 ? { ...p, nome: 'PATRICIA S. MOURA', cpf: '10020030099' } : p));
  pessoas.push({ ...pessoa(linhas[0]), codigo: 77, nome: 'TIAGO FERRAZ BUENO', cpf: '20030040088' });
  fs.mkdirSync(pasta, { recursive: true });
  const gravar = (nome, conteudo) => fs.writeFileSync(path.join(pasta, nome), conteudo);
  gravar('folha-pholha.xlsx', arquivos.pholha(pessoas));
  gravar('folha-pholha-codigo-novo.xlsx', arquivos.pholha(pessoas.map((p) => (p.codigo === 2 || p.codigo === 3 ? { ...p, eventos: [...p.eventos, ['215', 'PREMIO ASSIDUIDADE', 'V', 15000]] } : p))));
  gravar('folha-dominio.xls', arquivos.dominio(linhas.filter((l) => l.NUM_REGISTRO).map((l) => ({
    registro: l.NUM_REGISTRO, nome: l.NOME.toUpperCase(), ctps: l.CTPS_NUM, serie: l.CTPS_SERIE,
    eventos: [...eventosDe(l.CODIGO).map(([codigo, descricao, , v]) => ({ codigo, descricao, meses: { [COMP.mes]: v / 100 } })), { codigo: '12', descricao: '13 SALARIO INTEGRAL', meses: { 13: SALARIOS[l.CODIGO] } }],
  })), 'biff8'));
  gravar('folha-questor.fun', arquivos.questor(linhas.map((l, i) => {
    const e = eventosDe(l.CODIGO);
    const soma = (t) => e.filter((x) => x[2] === t).reduce((s, x) => s + x[3], 0);
    return { cpf: l.CPF.replace(/\D/g, ''), codigo: l.CODIGO, nome: l.NOME.toUpperCase(), salario: c(SALARIOS[l.CODIGO]), vencimentos: soma('V'), descontos: soma('D'), liquido: soma('V') - soma('D') + (i === 0 ? 500 : 0), competencia: COMP.texto };
  })));
}

module.exports = { gerar, gravarArquivos };

if (require.main === module) {
  if (!process.argv[2]) { console.error('Informe a pasta dos arquivos: node demo/dados/importar_holerites.js <pasta>'); process.exit(1); }
  gravarArquivos(process.argv[2]).then(() => u.fechar()).then(() => console.log(`Arquivos de folha em ${process.argv[2]}`)).catch((e) => { console.error(e); process.exit(1); });
}
