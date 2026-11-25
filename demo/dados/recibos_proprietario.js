// Imobiliária > Recibos > Consulta recibos do proprietário: cenário fictício para os prints e os testes da tela.
//   - duas ordens de repasse faturadas "no desktop" (por SQL, como a do mês passado de ordens_repasse.js), com o
//     movimento definitivo (aluguel RA e taxa TA) ligado à pré-nota, a pré-nota de cada proprietário e o título a pagar
//     "REP" ligado a ela em contrato_adm_ct_pagar:
//       * "Demo - recibos de dois meses atrás" (empresa 1): quatro proprietários — Cimentex com o recibo emitido e
//         enviado por e-mail (título pago), Hidrotec emitido pelo Rafael e não enviado, Tintas Aurora não emitido e
//         Helena Prado Martins (pessoa física, sem e-mail no cadastro) não emitido;
//       * "Demo - recibos da filial Londrina" (empresa 2): Hidrotec, não emitido — só quem tem a empresa 2 liberada vê
//         (o Rafael tem só a empresa 1);
//   - a proprietária fictícia "Helena Prado Martins" (fornecedor pessoa física, sem e-mail), cópia de um fornecedor do demo;
//   - Rafael Tavares (3) sem a permissão 457.01 (só 456.01/456.05 de ordens_repasse.js): o menu e a tela mostram o aviso.
// Reexecutável: as ordens "Demo - recibos ..." e o que foi ligado a elas são recriados. Roda depois de ordens_repasse.js.
const u = require('./util');

async function clonarFornecedor(base, campos) {
  const T = u.T;
  const [existe] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_forn')} WHERE RAZAO_SOCIAL = ?`, [campos.RAZAO_SOCIAL]);
  if (existe) {
    await u.sql(`UPDATE ${T('publico', 'cad_forn')} SET ${Object.keys(campos).map((c) => `\`${c}\` = ?`).join(', ')} WHERE CODIGO = ?`, [...Object.values(campos), existe.CODIGO]);
    return existe.CODIGO;
  }
  const cols = (await u.sql(`SELECT COLUMN_NAME c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'cad_forn' AND EXTRA NOT LIKE '%auto_increment%'`,
    [`${u.PREFIXO}_publico`])).map((x) => x.c);
  const valores = cols.map((c) => (campos[c] !== undefined ? '?' : `\`${c}\``));
  const params = cols.filter((c) => campos[c] !== undefined).map((c) => campos[c]);
  const r = await u.sql(`INSERT INTO ${T('publico', 'cad_forn')} (${cols.map((c) => `\`${c}\``).join(', ')}) SELECT ${valores.join(', ')} FROM ${T('publico', 'cad_forn')} WHERE CODIGO = ?`,
    [...params, base]);
  return r.insertId;
}

async function limpar(T) {
  const ordens = (await u.sql(`SELECT ID_ORDEM id FROM ${T('principal', 'ordens_contrato_adm')} WHERE DESCRICAO LIKE 'Demo - recibos %'`)).map((o) => o.id);
  if (!ordens.length) return;
  await u.sql(`DELETE FROM ${T('financeiro', 'ct_pagar')} WHERE CODIGO IN (SELECT LIG_CODIGO_CT_PAGAR FROM ${T('principal', 'contrato_adm_ct_pagar')}
    WHERE LIG_ID_ORDEM_ADM IN (?) AND LIG_CODIGO_CT_PAGAR > 0)`, [ordens]);
  await u.sql(`DELETE FROM ${T('principal', 'contrato_adm_ct_pagar')} WHERE LIG_ID_ORDEM_ADM IN (?)`, [ordens]);
  for (const t of ['mvto_contrato_adm', 'prenota_servico']) await u.sql(`DELETE FROM ${T('principal', t)} WHERE LIG_ID_ORDEM_ADM IN (?)`, [ordens]);
  await u.sql(`DELETE FROM ${T('principal', 'ordens_contrato_adm')} WHERE ID_ORDEM IN (?)`, [ordens]);
}

const fimDoMes = (iso) => {
  const [a, m] = iso.split('-').map(Number);
  return `${iso.slice(0, 7)}-${String(new Date(a, m, 0).getDate()).padStart(2, '0')}`;
};

/** Ordem faturada com o movimento, as pré-notas e os títulos a pagar de cada proprietário. Devolve { ordem, ligacoes: { proprietario: id } }. */
async function ordemFaturada(T, { descricao, filial, referencia, proprietarios, servico, plano, tipoRec, locacoes }) {
  const comp = referencia;
  const ordem = await u.inserir('principal', 'ordens_contrato_adm', [{
    DESCRICAO: descricao, LIG_ID_FILIAL: filial, SITUACAO: 'F', DATA_REFER_FATUR: fimDoMes(comp), DATA_PGTO_INICIAL: `${comp.slice(0, 7)}-01`,
    DATA_PGTO_FINAL: fimDoMes(comp), DATA_CADASTRO: comp, DATA_ALTERACAO: comp, DATA_FATURAMENTO: comp, DATA_LANCAMENTO: comp, DATA_VENCIMENTO: comp,
    TOTAL_VALOR: 0, LIG_ID_PLANO_FINANCEIRO: plano, LIG_ID_TIPO_RECEBIMENTO: tipoRec, CONSIDERAR_TITULOS: 'S',
  }]);
  const ligacoes = {};
  let total = 0;
  for (const [i, p] of proprietarios.entries()) {
    const loc = locacoes[i % locacoes.length];
    const taxa = Math.round(p.aluguel * 10) / 100;
    const repasse = Math.round((p.aluguel - taxa) * 100) / 100;
    total += repasse;
    const prenota = await u.inserir('principal', 'prenota_servico', [{
      LIG_ID_FILIAL: filial, LIG_ID_PROPRIETARIO: p.codigo, LIG_ID_ORDEM_ADM: ordem, TOTAL_SERVICO: taxa, TOTAL_ALUGUEL: p.aluguel, TOTAL_DESCONTO: 0,
      TOTAL_REPASSE: repasse, DEFINITIVO: 'S', DATA_CADASTRO: comp, HISTORICO: `Repasse demo ordem ${ordem}`, LIG_ID_SERVICO: servico, LIG_ID_PLANOFINANCEIRO: plano,
      CFOP: '5.933', RETER_PIS_COFINS: 'N', RETER_ISS: 'N', CST_COFINS: '99', CST_PIS: '99',
    }]);
    for (const [tipo, valor, dc] of [['RA', repasse, 'C'], ['TA', taxa, 'D']]) {
      await u.inserir('principal', 'mvto_contrato_adm', [{
        EXERCICIO: Number(comp.slice(0, 4)), COMPETENCIA: Number(comp.slice(5, 7)), LIG_ID_PROPRIETARIO: p.codigo, VALOR: valor, DEB_CRE: dc,
        OBSERVACAO: `${loc.nome} REF: ${comp.slice(5, 7)}/${comp.slice(0, 4)} Ordem Repasse ${ordem}`, DATA_LANCAMENTO: comp, VENCIMENTO: comp, DEFINITIVO: 'S',
        LIG_ID_ORDEM_ADM: ordem, TIPO_LANCAMENTO: tipo, LIG_ID_IMOVEL: loc.imovel, TIPO_IMOVEL: 'B', LIG_CODIGO_CT_RECEB_GERADOR: 0, VALOR_ALUGUEL: p.aluguel,
        VALOR_DESCONTO: 0, BASE_CALCULO_IR: repasse, LIG_ID_LOCACAO: loc.locacao, PERC_TAXA_ADM: tipo === 'TA' ? 10 : 0, LIG_ID_SERVICO: servico, LIG_ID_PRENOTA: prenota,
      }]);
    }
    const pago = !!p.pago;
    const pagar = await u.inserir('financeiro', 'ct_pagar', [{
      FILIAL: filial, DOCUMENTO: `REP${String(p.codigo).padStart(4, '0')}/${ordem}`, FORNECEDOR: p.codigo, VALOR: repasse, VENCIMENTO: u.dia(p.vencimento),
      HISTORICO: `Repasse demo ordem ${ordem}`, CENTRO_CUSTO: plano, SERIE: 0, DEPART: 0, VALOR_PAGO: pago ? repasse : 0, DATA_PGTO: pago ? u.dia(p.vencimento) : '0000-00-00',
      PARCIAL: 'N', DATA_LANCAMENTO: comp, PARCELA: 1, ACEITE: ' ', TIPO_PAGAMENTO: tipoRec, COMPETENCIA: `${comp.slice(5, 7)}/${comp.slice(0, 4)}`, IMPRESSO: 'N',
      AGRUP_ORIGEM: 0, AGRUP_DESTINO: 0, COMPRADOR: 1,
    }]);
    ligacoes[p.codigo] = await u.inserir('principal', 'contrato_adm_ct_pagar', [{
      LIG_CODIGO_CT_PAGAR: pagar, LIG_CODIGO_CT_RECEB_GERADOR: 0, LIG_ID_ORDEM_ADM: ordem, LIG_ID_PRENOTA: prenota,
      DATA_EMISSAO_RECIBO: p.emitido ? u.dia(p.emitido) : '0000-00-00', ID_USUARIO_EMISSOR_RECIBO: p.emitido ? (p.emissor || 1) : 0,
      DATA_ENVIO_EMAIL: p.enviado ? u.dia(p.enviado) : '0000-00-00',
    }]);
  }
  await u.sql(`UPDATE ${T('principal', 'ordens_contrato_adm')} SET TOTAL_VALOR = ? WHERE ID_ORDEM = ?`, [Math.round(total * 100) / 100, ordem]);
  return { ordem, ligacoes };
}

async function gerar(ctx) {
  const T = u.T;
  for (const [banco, tabela] of [['principal', 'ordens_contrato_adm'], ['principal', 'contrato_adm_ct_pagar'], ['principal', 'prenota_servico']]) {
    if (!(await u.existeTabela(banco, tabela))) { ctx.avisos.push(`Recibos do proprietário: o banco demo não tem a tabela ${tabela}.`); return; }
  }
  await limpar(T);
  const fornecedores = (await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_forn')} ORDER BY CODIGO LIMIT 3`)).map((f) => f.CODIGO);
  const locacoes = await u.sql(`SELECT li.LIG_ID_LOCACAO locacao, li.LIG_ID_IMOVEL imovel, b.NUMERO nome FROM ${T('principal', 'locacao_imoveis')} li
    JOIN ${T('principal', 'boxes')} b ON b.ID_BOX = li.LIG_ID_IMOVEL AND li.TIPO_IMOVEL = 'B' WHERE b.NUMERO LIKE 'Sala Demo 60%' ORDER BY b.NUMERO`);
  const [servico] = await u.sql(`SELECT CODIGO FROM ${T('publico', 'cad_serv')} WHERE APLICACAO = 'Repasse de aluguel'`);
  const [tipoRec] = await u.sql(`SELECT CODIGO FROM ${T('financeiro', 'tip_rece')} WHERE FILIAL = 1 AND COALESCE(ATIVO, 'S') <> 'N' ORDER BY CODIGO LIMIT 1`);
  const [plano] = await u.sql(`SELECT CODIGO FROM ${T('principal', 'plano_financeiro')} ORDER BY CODIGO LIMIT 1`);
  if (fornecedores.length < 3 || !locacoes.length || !tipoRec || !plano) {
    ctx.avisos.push('Recibos do proprietário: faltam fornecedores, as salas de ordens_repasse.js, tipo de recebimento ou plano financeiro no demo.');
    return;
  }
  const helena = await clonarFornecedor(fornecedores[0], {
    RAZAO_SOCIAL: 'Helena Prado Martins', NOME_FANTASIA: '', FIS_JUR: 'F', CNPJ: '284.613.950-07', INSCRICAO: '', email: '', TELEFONE: '(44) 3027-4418',
    CELULAR: '(44) 99812-3307', ENDERECO: 'Rua das Palmeiras', NUMERO: '215', BAIRRO: 'Zona 7', CIDADE: 'Maringá', ESTADO: 'PR', CEP: '87020-210',
  });
  const comum = { servico: servico ? servico.CODIGO : 0, plano: plano.CODIGO, tipoRec: tipoRec.CODIGO, locacoes };
  const doisMeses = await ordemFaturada(T, {
    ...comum, descricao: 'Demo - recibos de dois meses atrás', filial: 1, referencia: u.dia(-65),
    proprietarios: [
      { codigo: fornecedores[0], aluguel: 2400, pago: true, vencimento: -55, emitido: -50, enviado: -49 },
      { codigo: fornecedores[1], aluguel: 1850, vencimento: -55, emitido: -48, emissor: 3 },
      { codigo: fornecedores[2], aluguel: 4100, vencimento: -55 },
      { codigo: helena, aluguel: 1600, vencimento: -55 },
    ],
  });
  const londrina = await ordemFaturada(T, {
    ...comum, descricao: 'Demo - recibos da filial Londrina', filial: 2, referencia: u.dia(-35),
    proprietarios: [{ codigo: fornecedores[1], aluguel: 3100, vencimento: -25 }],
  });
  // Rafael (3) sem a 457: a tela e o menu mostram o aviso (as permissões 456 dele vêm de ordens_repasse.js)
  await u.sql(`DELETE FROM ${T('principal', 'permissoes')} WHERE VENDEDOR = 3 AND OPCOES LIKE '457.%'`);
  ctx.contagem['Recibos do proprietário (ordens faturadas)'] = [doisMeses.ordem, londrina.ordem].filter(Boolean).length;
}

module.exports = { gerar };
