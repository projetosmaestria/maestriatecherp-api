// Ocorrências de entrega (Vendas > Ocorrências de entrega, arquivo OCOREN das transportadoras): configurador com o 21
// (estabelecimento fechado) avisando o vendedor e o 80 (extravio total) como problema avisando o supervisor; dois arquivos
// OCOREN 3.1 fictícios importados pela API (coleta, entrega, entrega programada, estabelecimento fechado seguido de
// entrega no dia seguinte, extravio com devolução, uma nota que não existe e um emissor que não é empresa do sistema —
// as duas últimas ficam pendentes para "Vincular nota" e "Reprocessar"), com uma linha de data inválida (erro da linha).
// Os arquivos são montados com notas, empresa e transportadora do próprio demo (services/vendas/ocoren/gerador31.js).
// Sozinho (com a API demo no ar): node demo/dados/ocorrencias_entrega.js
const u = require('./util');
const { montar31 } = require('../../services/vendas/ocoren/gerador31');

const digitos = (v) => String(v || '').replace(/\D/g, '');
const dh = (dia, hora) => `${u.dia(dia)} ${hora}`;

async function gerar(ctx) {
  const T = u.T;
  if (!(await u.existeTabela('principal', 'ocorrencia_entrega'))) {
    if (ctx && ctx.avisos) ctx.avisos.push('Ocorrências de entrega: rode scripts_banco/script_ocoren.sql no demo.');
    return 0;
  }
  const [empresa] = await u.sql(`SELECT FILIAL filial, CNPJ cnpj FROM ${T('principal', 'empresas')} WHERE FILIAL = 1`);
  const notas = await u.sql(`SELECT n.CODIGO codigo, n.NUMERO_NF numero, TRIM(s.SERIE) serie, n.TRANSPORTADORA transportadora
      FROM ${T('principal', 'cad_nf')} n JOIN ${T('principal', 'series')} s ON s.CODIGO = n.SERIE AND s.FILIAL = n.FILIAL
     WHERE n.FILIAL = 1 AND s.ORIGEM = 'P' AND IFNULL(n.CANCELADA, 'N') <> 'S' AND n.CLI_FOR = 'C' AND n.PEDIDO > 0
     ORDER BY n.CODIGO DESC LIMIT 5`);
  const [transp] = await u.sql(`SELECT CODIGO codigo, CNPJ cnpj, RAZAO_SOCIAL nome FROM ${T('publico', 'cad_forn')}
     WHERE CODIGO IN (SELECT TRANSPORTADORA FROM ${T('principal', 'cad_nf')} WHERE TRANSPORTADORA > 0) AND CNPJ <> '' ORDER BY CODIGO LIMIT 1`);
  if (!empresa || notas.length < 4 || !transp) {
    if (ctx && ctx.avisos) ctx.avisos.push('Ocorrências de entrega: faltam notas de saída da empresa 1 com pedido ou transportadora com CNPJ.');
    return 0;
  }
  const emissor = digitos(empresa.cnpj);
  const transportadora = { cnpj: digitos(transp.cnpj), nome: String(transp.nome).toUpperCase().slice(0, 40) };
  const oc = (nota, codigo, quando, extra = {}) => ({ cnpj_emissor: emissor, serie: nota.serie, numero_nf: nota.numero, codigo, data_hora: quando, ...extra });
  const [n1, n2, n3, n4, n5] = notas;

  // Configurador (pela API, para o log de alterações)
  await u.api('PUT', '/ocorrencias_entrega/codigos/21', { efeito: 'INFORMA', avisar_vendedor: 'S' }, { tolerar: true });
  await u.api('PUT', '/ocorrencias_entrega/codigos/80', { efeito: 'PROBLEMA', avisar_vendedor: 'S', avisar_usuarios: [1] }, { tolerar: true });

  const arquivo1 = montar31({
    remetente: transportadora.nome, destinatario: 'EXEMPLO MATERIAIS', data: dh(-3, '18:00'), transportadora,
    ocorrencias: [
      oc(n1, '00', dh(-5, '09:10'), { texto: 'MERCADORIA COLETADA NO REMETENTE' }),
      oc(n1, '01', dh(-3, '14:32'), { observacao: '03', texto: 'RECEBIDO NA PORTARIA' }),
      oc(n2, '00', dh(-5, '09:15'), { texto: 'MERCADORIA COLETADA NO REMETENTE' }),
      oc(n2, '21', dh(-3, '10:05'), { texto: 'ESTABELECIMENTO FECHADO NA TENTATIVA DE ENTREGA' }),
      oc(n3, '80', dh(-3, '16:40'), { observacao: '01', texto: 'EXTRAVIO TOTAL - ABERTO PROCESSO DE INDENIZACAO' }),
      { cnpj_emissor: emissor, serie: n4.serie, numero_nf: 99999901, codigo: '01', data_hora: dh(-3, '11:00'), texto: 'NOTA NAO CADASTRADA NO DEMO' },
      { cnpj_emissor: '55667788000186', serie: '1', numero_nf: 4521, codigo: '01', data_hora: dh(-3, '11:20'), texto: 'EMISSOR DE OUTRA EMPRESA' },
      { linhaBruta: `342${emissor}${String(n4.serie).padEnd(3, ' ')}${String(n4.numero).padStart(8, '0')}0131022026100000DATA INVALIDA` },
    ],
  });
  const arquivo2 = montar31({
    remetente: transportadora.nome, destinatario: 'EXEMPLO MATERIAIS', data: dh(-1, '18:00'), transportadora,
    ocorrencias: [
      oc(n2, '01', dh(-2, '09:45'), { texto: 'ENTREGUE NA SEGUNDA TENTATIVA' }),
      oc(n4, '91', dh(-1, '08:00'), { texto: 'ENTREGA PROGRAMADA COM O CLIENTE' }),
      ...(n5 ? [oc(n5, '00', dh(-1, '15:00'), { texto: 'COLETA', redespacho: { cnpj: transportadora.cnpj, filial: 'MGA', serie: '1', numero: '000000004321', texto: 'REDESPACHO FICTICIO' } })] : []),
    ],
  });
  let qtd = 0;
  for (const [nome, texto] of [['OCOREN_EXEMPLO_1.txt', arquivo1], ['OCOREN_EXEMPLO_2.txt', arquivo2]]) {
    const r = await u.api('POST', '/ocorrencias_entrega/importar', { nome, conteudo: Buffer.from(texto, 'latin1').toString('base64') }, { tolerar: true });
    if (r && r.resumo) qtd += r.resumo.ocorrencias;
  }
  if (ctx && ctx.contagem) ctx.contagem['ocorrências de entrega'] = qtd;
  return qtd;
}

module.exports = { gerar };

if (require.main === module) {
  (async () => {
    await u.prepararApi();
    console.log('ocorrências gravadas:', await gerar({ avisos: [], contagem: {} }));
    if (u.falhas.length) console.log(u.falhas.join('\n'));
    await u.fechar();
  })().catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}
