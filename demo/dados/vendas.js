// Status, tipos de pedido, transações, caixas/carrinhos, caixas padronizadas e grupos de usuários (pela API demo, com auditoria).
const u = require('./util');

// [descrição, cor (TColor do desktop: $00BBGGRR), orçamentos, pedidos, ativo]
const STATUS = [
  ['Aguardando aprovação', 0x00A5FF, 'S', 'S', true], ['Aprovado', 0x00A000, 'S', 'S', true], ['Em separação', 0xC08000, 'N', 'S', true],
  ['Separado', 0xFF8000, 'N', 'S', true], ['Aguardando pagamento', 0x0080FF, 'S', 'S', true], ['Pago', 0x008000, 'N', 'S', true],
  ['Faturado', 0x800000, 'N', 'S', true], ['Em rota de entrega', 0x808000, 'N', 'S', true], ['Entregue', 0x408000, 'N', 'S', true],
  ['Retirado na loja', 0x408040, 'N', 'S', true], ['Aguardando mercadoria', 0x0000C0, 'S', 'S', true], ['Orçamento enviado', 0xC0C000, 'S', 'N', true],
  ['Orçamento perdido', 0x808080, 'S', 'N', true], ['Cancelado', 0x0000FF, 'S', 'S', true], ['Devolvido', 0x404080, 'N', 'S', false],
];
// [descrição, compras, vendas, site, dias parcela, ativo]
const TIPOS_PEDIDO = [
  ['Venda balcão', 'N', 'S', 'N', null, true], ['Venda com entrega', 'N', 'S', 'N', null, true], ['Venda para obra (faturamento mensal)', 'N', 'S', 'N', 30, true],
  ['Venda pelo site', 'N', 'S', 'S', null, true], ['Venda por telefone / WhatsApp', 'N', 'S', 'N', null, true], ['Orçamento', 'N', 'S', 'N', null, true],
  ['Troca de mercadoria', 'N', 'S', 'N', null, true], ['Bonificação', 'N', 'S', 'N', null, true], ['Consignação', 'N', 'S', 'N', null, false],
  ['Compra para revenda', 'S', 'N', 'N', 28, true], ['Compra de uso e consumo', 'S', 'N', 'N', null, true], ['Compra de ativo imobilizado', 'S', 'N', 'N', null, true],
  ['Devolução de cliente', 'S', 'S', 'N', null, true], ['Transferência entre depósitos', 'S', 'S', 'N', null, true], ['Encomenda sob medida', 'N', 'S', 'N', 15, true],
];
// [nome, natureza, tipo, entrada/saída, cliente/fornecedor]
const TRANSACOES = [
  ['Venda de mercadoria', 'Venda de mercadoria adquirida de terceiros', 'V', 'S', 'C'], ['Venda fora do estado', 'Venda de mercadoria a não contribuinte de outra UF', 'V', 'S', 'C'],
  ['Venda a consumidor (NFC-e)', 'Venda a consumidor final', 'V', 'S', 'C'], ['Venda para entrega futura', 'Venda para entrega futura', 'V', 'S', 'C'],
  ['Remessa de entrega futura', 'Remessa de mercadoria em venda para entrega futura', 'O', 'S', 'C'], ['Bonificação', 'Remessa em bonificação', 'O', 'S', 'C'],
  ['Devolução de venda', 'Devolução de venda de mercadoria', 'D', 'E', 'C'], ['Compra para revenda', 'Compra de mercadoria para revenda', 'C', 'E', 'F'],
  ['Compra de uso e consumo', 'Compra de material para uso e consumo', 'C', 'E', 'F'], ['Compra de ativo imobilizado', 'Compra de bem para o ativo imobilizado', 'C', 'E', 'F'],
  ['Devolução de compra', 'Devolução de compra para revenda', 'D', 'S', 'F'], ['Frete sobre compras', 'Aquisição de serviço de transporte', 'H', 'E', 'F'],
  ['Transferência entre filiais (saída)', 'Transferência de mercadoria', 'T', 'S', 'C'], ['Transferência entre filiais (entrada)', 'Transferência de mercadoria', 'T', 'E', 'F'],
  ['Remessa para conserto', 'Remessa de ferramenta para conserto', 'O', 'S', 'F'], ['Retorno de conserto', 'Retorno de ferramenta enviada para conserto', 'O', 'E', 'F'],
  ['Complemento de ICMS', 'Nota complementar de ICMS', 'L', 'S', 'C'], ['Troca de mercadoria', 'Troca de mercadoria em garantia', 'P', 'E', 'C'],
];
const CAIXAS = Array.from({ length: 15 }, (_, i) => i < 10
  ? [`CAR-${String(i + 1).padStart(3, '0')}`, `Carrinho ${String(i + 1).padStart(2, '0')}`]
  : [`CX-${String(i - 9).padStart(3, '0')}`, `Caixa plástica grande ${String(i - 9).padStart(2, '0')}`]);
// Caixas padronizadas (embalagem dos volumes na conferência): [código, nome, comprimento, largura, altura (cm), tara (kg)]
const CAIXAS_PADRAO = [
  ['1', 'Nº 1 Tapa sol', 253, 41, 55, 3.8], ['02', 'Nº 02 Calha / palhetas', 15, 15, 80, 0.6], ['03', 'Nº 03 Caixa retrovisor', 97, 52, 52, 2.1],
  ['05', 'Nº 05', 46, 30, 30, 0.7], ['06', 'Nº 06', 110, 42, 100, 3.2], ['7', 'Nº 7', 57, 40, 30, 0.9],
  ['8', 'Nº 8 Suporte paralama', 28, 20, 98, 0.8], ['09', 'Nº 09 Pequena corte / vinco', 24, 20, 7, 0.15], ['10', 'Nº 10 Brinde', 40, 21, 18, 0.3],
  ['11', 'Nº 11 Kit mola', 53, 20, 32, 0.6], ['12', 'Nº 12 Grade menor', 210, 12, 65, 2.4], ['13', 'Nº 13 Grade maior', 220, 15, 90, 3.1],
  ['15', 'Nº 15', 62, 86, 63, 1.9], ['16', 'Nº 16 Sem logo', 31, 30, 31, null], ['27', 'Nº 27', 70, 70, 35, 1.4],
];
// [descrição, permissões, ativo]
const GRUPOS_USUARIO = [
  ['Vendedores de balcão', ['001.01', '001.02', '009.01', '432.01'], true], ['Vendedores externos', ['001.01', '001.02', '001.03', '009.01', '347.01', '348.01'], true],
  ['Caixa', ['001.01', '009.01'], true], ['Estoque e recebimento', ['009.01', '009.03', '002.01', '1003.01'], true],
  ['Compras', ['002.01', '002.02', '002.03', '009.01', '009.02', '009.03', '010.01', '011.01', '012.01'], true],
  ['Financeiro', ['114.01', '122.01', '122.02', '122.03', '064.01', '120.01'], true], ['Gerência', ['001.01', '001.02', '001.03', '001.04', '002.01', '002.02', '002.03', '009.01', '009.02', '009.03'], true],
  ['Expedição e entregas', ['006.01', '1000.01', '1001.01', '1036.01'], true], ['Cadastro de produtos', ['009.01', '009.02', '009.03', '010.01', '010.02', '011.01', '011.02', '012.01', '012.02', '300.01', '057.01'], true],
  ['Atendimento pós-venda', ['001.01', '009.01'], true], ['Estagiários', ['001.01', '009.01'], false], ['Auditoria', ['001.01', '002.01', '009.01', '114.01', '064.01'], true],
];

const caixaPadrao = ([codigo, nome, comprimento, largura, altura, tara]) => ({ codigo, nome, comprimento, largura, altura, tara, ativo: 'S' });

async function gerar(ctx) {
  const id = { status: [], tipo: [], transacao: [], caixa: [], grupoUsuario: [] };
  for (const [i, [descricao, cor, orc, ped, ativo]] of STATUS.entries()) {
    const r = await u.api('POST', '/status', { descricao, cor, ordem: i + 1, exibir_em_orcamentos: orc, exibir_em_pedidos: ped, aprovar_ordem_servico: 'N', site: i < 9 ? 'S' : 'N', visivel_cliente_online: i < 9 ? 'S' : 'N', situacao: ativo ? 'True' : 'False', mostrar_financeiro: i === 4 || i === 5 ? 'True' : 'False' });
    id.status.push(u.idDe(r));
  }
  await u.api('PUT', `/status/${id.status[7]}`, { descricao: 'Saiu para entrega', cor: 0x808000 });
  await u.api('PUT', `/status/${id.status[12]}`, { situacao: 'False' });

  for (const [descricao, compras, vendas, site, dias, ativo] of TIPOS_PEDIDO) {
    const r = await u.api('POST', '/tipo_pedido', { descricao, compras, vendas, site, obrigatorio_anexo_pedido: 'N', dias_parcela_faturamento: dias, codigo_externo: '', ativo: ativo ? 'S' : 'N' });
    id.tipo.push(u.idDe(r));
  }
  await u.api('PUT', `/tipo_pedido/${id.tipo[2]}`, { descricao: 'Venda para obra (faturamento quinzenal)', dias_parcela_faturamento: 15 });
  // "Anexo obrigatório no pedido" só pode ser marcado com o parâmetro do sistema "Permitir exigir anexo no pedido" ligado
  await u.sql(`UPDATE ${u.T('principal', 'parametros')} SET OBRIGATORIO_ANEXO_PEDIDO = 'S'`);
  await u.api('PUT', `/tipo_pedido/${id.tipo[7]}`, { obrigatorio_anexo_pedido: 'S' });

  // A API só cria transação copiando uma transação modelo (dezenas de configurações fiscais que só o
  // desktop edita): as duas primeiras (venda e compra) entram por SQL e servem de modelo para as demais
  // CFOP01 guarda o código da regra de CFOP (regras_cfop), validado ao duplicar: as regras de exemplo entram antes
  const cfops = require('./transacoes_cadastro');
  await cfops.garantirRegras();
  const modelos = {};
  for (const [codigo, [nome, natureza, tipo, entSai, cliFor], cfop] of [[1, TRANSACOES[0], await cfops.regra('102', 'S')], [2, TRANSACOES[7], await cfops.regra('102', 'E')]]) {
    modelos[entSai] = await u.inserir('principal', 'transacoes', [{ FILIAL: ctx.empresa, CODIGO: codigo, NOME: nome, NATUREZA: natureza, TIPO: tipo, ENT_SAI: entSai, CLI_FOR: cliFor,
      GERA_FINANCEIRO: 'S', PRODUTOS: 'S', SERVICOS: 'N', ESTOQUE: 'S', CFOP01: cfop, CENTRO_CUSTO: 0, SERIE1: 1, ATIVA: 'S' }]);
  }
  id.transacao.push(modelos.S);
  for (const [i, [nome, natureza, tipo, entSai, cliFor]] of TRANSACOES.entries()) {
    if (i === 0 || i === 7) continue;
    const corpo = { duplicar_de: modelos[entSai], filial: ctx.empresa, nome, natureza, tipo, ent_sai: entSai, cli_for: cliFor, ativa: i === 16 ? 'N' : 'S', centro_custo: 0, depart: entSai === 'S' ? 1 : 2, setor: entSai === 'S' ? 1 : 2, serie1: i === 2 ? 2 : 1, serie2: 0, serie3: 0, serie4: 0, serie5: 0,
      // Permuta: a transação de venda do faturamento de saída é obrigatória (a venda modelo, código 1)
      ...(tipo === 'P' ? { trans_permuta: 1 } : {}) };
    const r = await u.api('POST', '/transacoes', corpo);
    id.transacao.push(u.idDe(r));
  }
  await u.api('PUT', `/transacoes/${id.transacao[0]}`, { natureza: 'Venda de mercadoria adquirida ou recebida de terceiros' });
  await u.api('PUT', `/transacoes/${id.transacao[13]}`, { ativa: 'N' });

  for (const [i, [codigo, nome]] of CAIXAS.entries()) {
    const r = await u.api('POST', '/caixa_carrinho', { empresa_id: ctx.empresa, codigo, nome, situacao: i === 6 ? 'M' : 'L', ativo: i === 14 ? 'N' : 'S' });
    id.caixa.push(u.idDe(r, 'id'));
  }
  await u.api('PUT', `/caixa_carrinho/${id.caixa[3]}`, { empresa_id: ctx.empresa, codigo: CAIXAS[3][0], nome: 'Carrinho 04 (plataforma)', situacao: 'L', ativo: 'S' }, { tolerar: true });
  await u.api('PUT', `/caixa_carrinho/${id.caixa[9]}`, { empresa_id: ctx.empresa, codigo: CAIXAS[9][0], nome: CAIXAS[9][1], situacao: 'M', ativo: 'S' }, { tolerar: true });

  // Caixas padronizadas da empresa 1 (uma inativa e uma alterada, para o histórico); a tabela vem do script_caixa_padrao.sql
  id.caixaPadrao = [];
  for (const [i, [codigo, nome, comprimento, largura, altura, tara]] of CAIXAS_PADRAO.entries()) {
    const r = await u.api('POST', '/caixa_padrao', { empresa_id: ctx.empresa, codigo, nome, comprimento, largura, altura, tara, ativo: 'S' }, { tolerar: true });
    id.caixaPadrao.push(u.idDe(r, 'id'));
  }
  if (id.caixaPadrao[13]) await u.api('PUT', `/caixa_padrao/${id.caixaPadrao[13]}`, { ...caixaPadrao(CAIXAS_PADRAO[13]), ativo: 'N' }, { tolerar: true });
  if (id.caixaPadrao[2]) await u.api('PUT', `/caixa_padrao/${id.caixaPadrao[2]}`, { ...caixaPadrao(CAIXAS_PADRAO[2]), nome: 'Nº 03 Caixa retrovisor / farol', tara: 2.3 }, { tolerar: true });

  const catalogo = new Set((await u.sql(`SELECT ITEM_IDX FROM ${u.T('principal', 'permissoes_funcoes')}`)).map((l) => l.ITEM_IDX));
  for (const [descricao, todas, ativo] of GRUPOS_USUARIO) {
    const permissoes = todas.filter((p) => catalogo.has(p));
    const r = await u.api('POST', '/grupo_usuario', { descricao, ativo: ativo ? 'S' : 'N', permissoes });
    id.grupoUsuario.push(u.idDe(r));
  }
  await u.api('PUT', `/grupo_usuario/${id.grupoUsuario[0]}`, { permissoes: [...GRUPOS_USUARIO[0][1], '001.03'].filter((p) => catalogo.has(p)) });
  await u.api('PUT', `/grupo_usuario/${id.grupoUsuario[5]}`, { descricao: 'Financeiro e cobrança' });
  // Colaboradores 2 a 5 nos grupos
  for (const [colab, grupo] of [[2, 0], [3, 4], [4, 5], [5, 7]]) {
    await u.sql(`UPDATE ${u.T('publico', 'cad_vend')} SET GRUPO_USUARIO_ID = ? WHERE CODIGO = ?`, [id.grupoUsuario[grupo], colab]);
  }

  ctx.vendas = id;
  Object.assign(ctx.contagem, { status: STATUS.length, tipos_pedido: TIPOS_PEDIDO.length, transacoes: TRANSACOES.length, caixas_carrinhos: CAIXAS.length, caixas_padronizadas: CAIXAS_PADRAO.length, grupos_usuarios: GRUPOS_USUARIO.length });
}

module.exports = { gerar };
