// Vendas > Utilitários > Pesagem (Balança): tickets fictícios dos últimos dias, gravados pela API (para o histórico ter
// inclusões e alterações reais): finalizadas, em aberto (só entrada e só saída), uma tara, com e sem nota, uma ligada a
// uma nota fiscal (exclusão bloqueada, 409) e uma origem/destino cadastrada pela própria pesagem.
// Reexecutável: não faz nada quando os tickets já existem (reconhecidos pelo traço "DEMO").
const u = require('./util');

// [dias atrás, hora de entrada, hora de saída (null = em aberto), entrada, saída, peso da nota, observação]
const PESAGENS = [
  [6, '07:42', '08:15', 14820, 33160, 18350, ''],
  [6, '09:10', '09:52', 15240, 34910, 19650, 'Carga conferida com o motorista.'],
  [6, '14:05', '14:40', 13980, 30720, 0, ''],
  [4, '08:02', '08:37', 28940, 12460, 16500, 'Recebimento de areia: descarga no pátio 2.'],
  [4, '10:20', '11:05', 31280, 14110, 17100, ''],
  [2, '07:30', '08:01', 14790, 33520, 18700, ''],
  [2, '13:15', '13:58', 15060, 35240, 20150, 'Lona trocada antes da saída.\nMotorista avisado da diferença na nota.'],
  [1, '09:25', '10:02', 12640, 27980, 15340, ''],
  [1, '15:48', '16:20', 14120, 31870, 17700, ''],
  [0, '07:50', null, 14930, 0, 18200, ''],
  [0, '08:25', null, 15310, 0, 0, 'Aguardando o carregamento.'],
];

async function gerar(ctx) {
  const PES = u.T('principal', 'cad_pesagem');
  if (!(await u.existeTabela('principal', 'cad_pesagem'))) return;
  const [ja] = await u.sql(`SELECT COUNT(*) qtd FROM ${PES} WHERE TRACO = 'DEMO'`);
  if (ja.qtd > 0) { ctx.contagem['Pesagens (balança)'] = ja.qtd; return; }

  const veiculos = await u.sql(`SELECT CODIGO, PLACA FROM ${u.T('publico', 'cad_veic')} WHERE PLACA <> '' ORDER BY CODIGO LIMIT 14`);
  const motoristas = await u.sql(`SELECT ID CODIGO FROM ${u.T('publico', 'cad_motorista')} ORDER BY ID LIMIT 6`);
  const clientes = await u.sql(`SELECT c.CODIGO, MIN(k.CODIGO) CONTATO FROM ${u.T('publico', 'cad_clie')} c LEFT JOIN ${u.T('publico', 'cli_cont')} k ON k.CLIENTE = c.CODIGO GROUP BY c.CODIGO ORDER BY c.CODIGO LIMIT 6`);
  const produtos = await u.sql(`SELECT CODIGO FROM ${u.T('publico', 'cad_prod')} ORDER BY CODIGO LIMIT 6`);

  // Origem/destino nova, como o botão "Nova" da pesagem
  const novo = await u.api('POST', '/pesagem/contatos', { cliente: clientes[0].CODIGO, nome: 'Pátio da obra', identificador: 'Obra 12 (exemplo)', telefone: u.celular() });
  clientes[0].CONTATO = novo.codigo;

  const gravar = async (metodo, rota, corpo) => (await u.api(metodo, rota, corpo)).pesagem;
  const ids = [];
  for (const [i, [dias, entrada, saida, peso1, peso2, nota, observacao]] of PESAGENS.entries()) {
    const cliente = clientes[i % clientes.length];
    const base = {
      placa: veiculos[i % veiculos.length].PLACA, veiculo: veiculos[i % veiculos.length].CODIGO, motorista: motoristas[i % motoristas.length].CODIGO,
      cliente: cliente.CODIGO, contato: cliente.CONTATO || 0, produto: produtos[i % produtos.length].CODIGO,
      nota: nota ? String(4100 + i) : '', peso_nota: nota, temperatura: i % 4 === 0 ? 24.5 : 0, traco: 'DEMO', revisao: i % 3 === 0 ? 'R1' : '', observacao, tipo_peso: 'MANUAL',
    };
    const data = u.dia(-dias);
    const p = await gravar('POST', '/pesagem/', { ...base, etapa: 'ENTRADA', peso: peso1 });
    ids.push(p.id);
    if (saida) {
      await gravar('PUT', `/pesagem/${p.id}`, { ...base, peso: peso2 });
      await gravar('PUT', `/pesagem/${p.id}`, { ...base, data_ent: data, hora_ent: entrada, data_sai: data, hora_sai: saida });
    } else {
      await u.sql(`UPDATE ${PES} SET HORA_PESAGEM_ENT = ? WHERE ID = ?`, [entrada, p.id]);
    }
  }
  // Só a saída pesada e uma tara do dia
  const resto = veiculos.slice(PESAGENS.length);
  if (resto[0]) ids.push((await gravar('POST', '/pesagem/', { placa: resto[0].PLACA, veiculo: resto[0].CODIGO, motorista: motoristas[0].CODIGO, cliente: clientes[1].CODIGO, produto: produtos[1].CODIGO, traco: 'DEMO', etapa: 'SAIDA', peso: 32450, tipo_peso: 'MANUAL' })).id);
  if (resto[1]) ids.push((await gravar('POST', '/pesagem/', { placa: resto[1].PLACA, veiculo: resto[1].CODIGO, motorista: motoristas[1].CODIGO, cliente: clientes[2].CODIGO, produto: produtos[2].CODIGO, traco: 'DEMO', etapa: 'TARA', peso: 14260, tipo_peso: 'MANUAL' })).id);
  // Ligada a uma nota: não pode ser excluída
  const [nf] = await u.sql(`SELECT MIN(CODIGO) CODIGO FROM ${u.T('principal', 'cad_nf')}`);
  if (nf && nf.CODIGO) await u.sql(`UPDATE ${PES} SET NOTA_ID = ? WHERE ID = ?`, [nf.CODIGO, ids[0]]);
  ctx.contagem['Pesagens (balança)'] = ids.length;
}

module.exports = { gerar };
