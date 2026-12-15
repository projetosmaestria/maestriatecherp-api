// PPCP > Retrabalhos (scripts_banco/script_retrabalhos.sql, permissão 1048), para os prints da wiki. Tudo fictício e
// gravado pela API (com histórico real), sobre os pedidos fictícios dos módulos anteriores:
//   - custo da hora de mão de obra da empresa 1 (R$ 78,50) pela tela de parâmetros da empresa;
//   - classificações: as 6 do script (incluídas pela API quando o banco foi recriado sem elas), "Fornecedor externo" incluída e "Montagem em campo" incluída e inativada;
//   - retrabalhos dos pedidos de comunicação visual (PVC-20x, com redes/dealers e cidades diferentes):
//       PVC-201 fachada: Instalação, resolvido, com diária da equipe em "outros custos"
//       PVC-201 letreiro: Transporte, enviado (situação trocada pela API: histórico)
//       PVC-204 totem: Expedição, aberto, com duas fotos
//       PVC-205 pórtico: Projetos, aberto, alterado pela API (descrição e outros custos: histórico)
//       PVC-202 placa: Comercial, em produção
//       PVC-206 fachada: Produção, resolvido há mais de um mês
//   - retrabalhos dos pedidos da serralheria (OPD-101, produtos com roteiro e estrutura):
//       grade: Produção, com OP de retrabalho gerada pela API (lote RET-<código>), apontada (2h30) e com material
//              utilizado -> custos completos e exclusão bloqueada (409)
//       porta de abrir: Fornecedor externo, com OP de retrabalho sem movimento (pode ser excluído)
//   - importação da planilha antiga pela API (simulação e gravação): PLAN-0001 (PVC-207, enviado) e PLAN-0002
//     (PVC-203, aberto, sem data de abertura).
// Rodar depois de dados/previsao_carregamento.js e dados/ppcp_ordem_producao.js.
// Sozinho: node demo/dados/retrabalhos.js (refaz só o que este módulo criou).
const zlib = require('zlib');
const u = require('./util');

const CUSTO_HORA = 78.5;
const CLASSIFICACOES_NOVAS = ['Fornecedor externo', 'Montagem em campo'];

/** PNG liso (cor de fundo com uma faixa), para as fotos fictícias do retrabalho. */
function png(largura, altura, fundo, faixa) {
	const crcTabela = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
	const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTabela[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
	const bloco = (tipo, dados) => {
		const t = Buffer.from(tipo); const tam = Buffer.alloc(4); tam.writeUInt32BE(dados.length);
		const c = Buffer.alloc(4); c.writeUInt32BE(crc(Buffer.concat([t, dados])));
		return Buffer.concat([tam, t, dados, c]);
	};
	const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(largura, 0); ihdr.writeUInt32BE(altura, 4); ihdr[8] = 8; ihdr[9] = 2;
	const linhas = [];
	for (let y = 0; y < altura; y++) {
		const cor = y > altura * 0.4 && y < altura * 0.6 ? faixa : fundo;
		linhas.push(Buffer.from([0, ...Array.from({ length: largura }, () => cor).flat()]));
	}
	return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), bloco('IHDR', ihdr), bloco('IDAT', zlib.deflateSync(Buffer.concat(linhas))), bloco('IEND', Buffer.alloc(0))]).toString('base64');
}

async function limpar() {
	const T = u.T;
	if (!(await u.existeTabela('principal', 'retrabalho'))) return;
	const pedidos = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_orca')} WHERE ID_INTERNA LIKE 'PVC-2%' OR ID_INTERNA LIKE 'OPD-10%'`)).map((l) => l.c);
	const registros = await u.sql(`SELECT CODIGO c, OP_RETRABALHO op FROM ${T('principal', 'retrabalho')} WHERE ID_ORIGEM LIKE 'PLAN-%'${pedidos.length ? ' OR PEDIDO IN (?)' : ''}`, pedidos.length ? [pedidos] : []);
	const ops = [...new Set([
		...registros.map((l) => l.op).filter(Boolean),
		...(await u.sql(`SELECT CODIGO c FROM ${T('producao', 'producoes')} WHERE LOTE LIKE 'RET-%'`)).map((l) => l.c),
	])];
	if (registros.length) {
		const ids = registros.map((l) => l.c);
		if (await u.existeTabela('principal', 'retrabalho_termo')) await u.sql(`DELETE FROM ${T('principal', 'retrabalho_termo')} WHERE RETRABALHO IN (?)`, [ids]);
		await u.sql(`DELETE FROM ${T('principal', 'retrabalho_anexo')} WHERE RETRABALHO IN (?)`, [ids]);
		await u.sql(`DELETE FROM ${T('principal', 'retrabalho')} WHERE CODIGO IN (?)`, [ids]);
		await u.sql(`DELETE FROM ${T('xlog', 'log_alteracao')} WHERE TABELA = 'retrabalho' AND REGISTRO_ID IN (?)`, [ids.map(String)]).catch(() => {});
		// Numeração volta ao menor livre (o MySQL ajusta para o maior código + 1): os prints mostram números baixos
		for (const t of ['retrabalho', 'retrabalho_anexo', 'retrabalho_termo']) await u.sql(`ALTER TABLE ${T('principal', t)} AUTO_INCREMENT = 1`).catch(() => {});
	}
	if (ops.length) {
		await u.sql(`DELETE FROM ${T('xlog', 'log_alteracao')} WHERE TABELA = 'producoes' AND REGISTRO_ID IN (?)`, [ops.map(String)]).catch(() => {});
		for (const t of ['apontamento', 'ajuste_empenho', 'ped_prod', 'operacao_producao']) await u.sql(`DELETE FROM ${T('producao', t)} WHERE PRODUCAO IN (?)`, [ops]);
		await u.sql(`DELETE FROM ${T('producao', 'producoes')} WHERE CODIGO IN (?)`, [ops]);
	}
	const novas = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'retrabalho_classificacao')} WHERE NOME IN (?)`, [CLASSIFICACOES_NOVAS])).map((l) => l.c);
	if (novas.length) {
		await u.sql(`DELETE FROM ${T('principal', 'retrabalho_classificacao')} WHERE CODIGO IN (?) AND CODIGO NOT IN (SELECT CLASSIFICACAO FROM ${T('principal', 'retrabalho')} WHERE CLASSIFICACAO IS NOT NULL)`, [novas]);
		await u.sql(`DELETE FROM ${T('xlog', 'log_alteracao')} WHERE TABELA = 'retrabalho_classificacao' AND REGISTRO_ID IN (?)`, [novas.map(String)]).catch(() => {});
	}
}

async function gerar(ctx) {
	const T = u.T;
	if (!(await u.existeTabela('principal', 'retrabalho'))) {
		if (ctx) ctx.avisos.push('Retrabalhos: aplique scripts_banco/script_retrabalhos.sql no demo (etapa ignorada).');
		return { ignorado: true };
	}
	await u.prepararApi();
	await limpar();

	const pedidos = Object.fromEntries((await u.sql(`SELECT ID_INTERNA m, CODIGO c FROM ${T('principal', 'cad_orca')} WHERE ID_INTERNA LIKE 'PVC-2%' OR ID_INTERNA LIKE 'OPD-10%'`)).map((l) => [l.m, l.c]));
	if (!pedidos['PVC-201'] || !pedidos['OPD-101']) {
		if (ctx) ctx.avisos.push('Retrabalhos: rode antes dados/previsao_carregamento.js e dados/ppcp_ordem_producao.js (etapa ignorada).');
		return { ignorado: true };
	}

	// Custo da hora de mão de obra (Empresas > Parâmetros da empresa > PPCP: retrabalhos)
	await u.api('PUT', '/parametros_sistema/empresa/1', { retrabalho_custo_hora: CUSTO_HORA });

	// Classificações: as do script + uma nova e uma inativada
	const classes = Object.fromEntries((await u.api('GET', '/retrabalho_classificacao')).data.map((c) => [c.nome, c.codigo]));
	// criar_bancos.sh copia só a estrutura: as 6 classificações iniciais do script entram aqui quando faltam
	for (const nome of ['Projetos', 'Expedição', 'Instalação', 'Transporte', 'Comercial', 'Produção']) {
		if (!classes[nome]) classes[nome] = (await u.api('POST', '/retrabalho_classificacao', { nome })).codigo;
	}
	classes['Fornecedor externo'] = (await u.api('POST', '/retrabalho_classificacao', { nome: 'Fornecedor externo' })).codigo;
	const montagem = (await u.api('POST', '/retrabalho_classificacao', { nome: 'Montagem em campo' })).codigo;
	await u.api('PUT', `/retrabalho_classificacao/${montagem}`, { nome: 'Montagem em campo', ativo: 'N' });

	const criar = async (dados) => (await u.api('POST', '/retrabalho', dados)).codigo;
	const foto = (nome, fundo, faixa) => ({ nome, tipo: 'image/png', conteudo: png(160, 110, fundo, faixa) });
	const r = {};
	r.fachada = await criar({
		pedido: pedidos['PVC-201'], item: 1, data_abertura: u.dia(-16), data_ocorrencia: u.dia(-17), classificacao: classes['Instalação'],
		descricao: 'Fachada instalada fora de prumo: a equipe voltou à obra para reposicionar os suportes.', situacao: 'R', data_resolucao: u.dia(-12),
		outros_custos: 420, outros_custos_descricao: 'Diária da equipe de instalação',
	});
	r.letreiro = await criar({
		pedido: pedidos['PVC-201'], item: 3, data_abertura: u.dia(-9), data_ocorrencia: u.dia(-10), classificacao: classes['Transporte'],
		descricao: 'Letreiro chegou com duas letras soltas por falta de calço na carga.', situacao: 'P', outros_custos: 180, outros_custos_descricao: 'Frete de retorno',
	});
	await u.api('PUT', `/retrabalho/${r.letreiro}/situacao`, { situacao: 'E' });
	r.totem = await criar({
		pedido: pedidos['PVC-204'], item: 2, data_abertura: u.dia(-3), data_ocorrencia: u.dia(-4), classificacao: classes['Expedição'],
		descricao: 'Totem embalado sem proteção nos cantos; a lateral do acrílico chegou riscada.',
		anexos_novos: [foto('totem-lateral.png', [210, 214, 220], [190, 40, 40]), foto('totem-embalagem.png', [235, 225, 200], [120, 90, 60])],
	});
	r.portico = await criar({
		pedido: pedidos['PVC-205'], item: 1, data_abertura: u.dia(-2), data_ocorrencia: u.dia(-2), classificacao: classes['Projetos'],
		descricao: 'Medida do vão diferente do projeto.',
	});
	await u.api('PUT', `/retrabalho/${r.portico}`, {
		descricao: 'Medida do vão 15 cm menor que a do projeto aprovado: refazer as travessas do pórtico.', outros_custos: 95, outros_custos_descricao: 'Nova visita técnica',
	});
	r.placa = await criar({
		pedido: pedidos['PVC-202'], item: 3, data_abertura: u.dia(-5), data_ocorrencia: u.dia(-6), classificacao: classes['Comercial'],
		descricao: 'Texto da placa aprovado pelo cliente com o telefone antigo da loja.', situacao: 'P',
	});
	r.antigo = await criar({
		pedido: pedidos['PVC-206'], item: 1, data_abertura: u.dia(-45), data_ocorrencia: u.dia(-46), classificacao: classes['Produção'],
		descricao: 'Bolha na película do ACM percebida na conferência final.', situacao: 'R', data_resolucao: u.dia(-40), outros_custos: 60, outros_custos_descricao: 'Película nova',
	});

	// Serralheria: OPs de retrabalho pelo serviço oficial de OP
	r.grade = await criar({
		pedido: pedidos['OPD-101'], item: 1, data_abertura: u.dia(-7), data_ocorrencia: u.dia(-8), classificacao: classes['Produção'],
		descricao: 'Solda trincada em duas grades da fachada: refazer os quadros.', anexos_novos: [foto('grade-solda.png', [90, 90, 95], [230, 160, 30])],
	});
	const opGrade = (await u.api('POST', `/retrabalho/${r.grade}/gerar_op`, { quantidade: 2, inicio: `${u.dia(-6)} 08:00:00` })).op_retrabalho;
	// Movimento da OP (apontamento de 2h30 na primeira etapa e o material usado): custos completos e exclusão bloqueada
	const [primeira] = await u.sql(`SELECT ID_REGISTRO id FROM ${T('producao', 'apontamento')} WHERE PRODUCAO = ? ORDER BY PRIORIDADE, ID_REGISTRO LIMIT 1`, [opGrade]);
	if (primeira) {
		await u.sql(`UPDATE ${T('producao', 'apontamento')} SET TEMPO_GASTO = '02:30:00', SITUACAO = 'FINALIZADO', DATA_INICIO = ?, DATA_TERMINO = ? WHERE ID_REGISTRO = ?`, [u.dia(-5), u.dia(-5), primeira.id]);
	}
	await u.sql(`UPDATE ${T('producao', 'ajuste_empenho')} SET UTILIZADO = QUANTIDADE WHERE PRODUCAO = ?`, [opGrade]);
	r.porta = await criar({
		pedido: pedidos['OPD-101'], item: 2, data_abertura: u.dia(-1), data_ocorrencia: u.dia(-1), classificacao: classes['Fornecedor externo'],
		descricao: 'Fechadura do fornecedor veio com o cilindro invertido; trocar e regular a porta.',
	});
	const opPorta = (await u.api('POST', `/retrabalho/${r.porta}/gerar_op`, {})).op_retrabalho;

	// Importação da planilha antiga (simulação e gravação)
	const linhas = [
		{ ID: 'PLAN-0001', OP: 'PVC-207', CLIENTE: '', DEALER: '', 'DATA DE ABERTURA': u.dia(-20).split('-').reverse().join('/'), 'DATA DA OCORRÊNCIA': u.dia(-21).split('-').reverse().join('/'),
			'CLASSIFICAÇÃO': 'Transporte', 'DESCRIÇÃO DO PRODUTO': 'Adesivo enrolado do lado errado no tubo, chegou marcado.', STATUS: 'Enviado' },
		{ ID: 'PLAN-0002', OP: 'PVC-203', 'DATA DA OCORRÊNCIA': u.dia(-3).split('-').reverse().join('/'), 'CLASSIFICAÇÃO': 'Instalação',
			'DESCRIÇÃO DO PRODUTO': 'Letreiro instalado com a fonte de LED sem acesso para manutenção.', STATUS: 'Aberto' },
	];
	await u.api('POST', '/retrabalho/importar', { linhas, simular: true });
	const importados = await u.api('POST', '/retrabalho/importar', { linhas, simular: false });

	// Termo de entrega: o da fachada (resolvida) em PDF, confirmado manualmente; o do letreiro (enviado) pelo XKEYchat
	// simulado, aguardando a resposta (responda com POST /_simulador/resposta { to: '5543999112233', text: 'SIM' })
	const termos = {};
	const fachada = await u.api('POST', `/retrabalho/${r.fachada}/termo`, {
		forma: 'P', data_entrega: u.dia(-12), hora_entrega: '15:20', responsavel: 'Marcos Lima', documento: '', observacao: 'Entregue ao encarregado da obra',
	});
	termos.fachada = fachada.termo.id;
	await u.api('POST', `/retrabalho/termo/${termos.fachada}/confirmar`, { observacao: 'Termo assinado na obra pelo encarregado' });
	termos.letreiro = await u.api('POST', `/retrabalho/${r.letreiro}/termo`, {
		forma: 'X', data_entrega: u.dia(-1), hora_entrega: '10:00', responsavel: 'Carla Nunes', celular: '(43) 99911-2233',
	}).then((x) => x.termo.id).catch((e) => { console.warn('Termo pelo XKEYchat não enviado (simulador fora do ar?):', e.message); return null; });

	if (ctx && ctx.contagem) ctx.contagem.retrabalhos = `${Object.keys(r).length + importados.resumo.incluidos} retrabalhos, OPs de retrabalho ${opGrade} e ${opPorta}`;
	return { retrabalhos: r, ops: [opGrade, opPorta], importacao: importados.resumo, termos };
}

module.exports = { gerar, limpar };

if (require.main === module) {
	gerar().then((r) => console.log('Retrabalhos:', JSON.stringify(r))).then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}
