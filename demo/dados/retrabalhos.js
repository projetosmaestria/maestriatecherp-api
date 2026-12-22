// PPCP > Retrabalhos (scripts_banco/script_retrabalhos.sql, permissão 1048), para os prints da wiki. Tudo fictício e
// gravado pela API (com histórico real), sobre os pedidos fictícios dos módulos anteriores:
//   - custo da hora de mão de obra da empresa 1 (R$ 78,50) pela tela de parâmetros da empresa;
//   - classificações: as 6 do script (incluídas pela API quando o banco foi recriado sem elas), "Fornecedor externo" incluída e "Montagem em campo" incluída e inativada;
//   - retrabalhos dos pedidos de comunicação visual (PVC-20x, com redes/dealers e cidades diferentes):
//       PVC-201 fachada: Instalação, resolvido, com a diária da equipe em despesa aprovada (título a pagar gerado)
//       PVC-201 letreiro: Transporte, enviado (situação trocada pela API: histórico)
//       PVC-204 totem: Expedição, aberto, com duas fotos
//       PVC-205 pórtico: Projetos, aberto, alterado pela API (descrição: histórico) e com despesa sem fornecedor
//   - despesas (script_retrabalho_despesas.sql, 1048.10/1048.11): aprovadas com título, pendentes (uma com cupom
//     NFC-e fictício com QR, lido pela API) e uma recusada
//       PVC-202 placa: Comercial, em produção
//       PVC-206 fachada: Produção, resolvido há mais de um mês
//   - retrabalhos dos pedidos da serralheria (OPD-101, produtos com roteiro e estrutura):
//       grade: Produção, com OP de retrabalho gerada pela API (lote RET-<código>), apontada (2h30) e com material
//              utilizado -> custos completos e exclusão bloqueada (409)
//       porta de abrir: Fornecedor externo, com OP de retrabalho sem movimento (pode ser excluído)
//   - portão basculante (OP original dos dados/ppcp.js, com quadro soldado semiacabado na estrutura): aberto e sem OP de
//     retrabalho, para a janela "Gerar OP de retrabalho" mostrar a engenharia e escolher só o subproduto
//   - compras e contas a pagar vinculadas à fachada (script_retrabalho_vinculos.sql): duas solicitações, um orçamento e um título
//   - importação da planilha antiga pela API (simulação e gravação): PLAN-0001 (PVC-207, enviado) e PLAN-0002
//     (PVC-203, aberto, sem data de abertura).
// Rodar depois de dados/previsao_carregamento.js e dados/ppcp_ordem_producao.js.
// Sozinho: node demo/dados/retrabalhos.js (refaz só o que este módulo criou).
const zlib = require('zlib');
const u = require('./util');

const CUSTO_HORA = 78.5;
const DESCRICAO_PORTAO = 'Solda do quadro do portão trincou no canto inferior: refazer só o quadro, o resto do portão está bom.';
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

/**
 * Cupom NFC-e fictício (JPEG com QR code de chave inventada) com o CNPJ de um fornecedor do demo, para o print da
 * leitura do comprovante. Dígitos verificadores válidos; nenhum dado real.
 */
async function cupomFicticio({ nome, cnpj, valor, data, numero }) {
	const sharp = require('sharp');
	const bwip = require('bwip-js');
	const c = String(cnpj || '').replace(/\D/g, '').padStart(14, '0');
	const dv = (b) => { let t = 0; let p = 2; for (let i = b.length - 1; i >= 0; i--) { t += Number(b[i]) * p; p = p === 9 ? 2 : p + 1; } const r = t % 11; return b + (r < 2 ? 0 : 11 - r); };
	const [a, m, d] = data.split('-');
	const chave = dv(`42${a.slice(2)}${m}${c}65001${String(numero).padStart(9, '0')}1${'27182818'}`);
	const qr = await bwip.toBuffer({ bcid: 'qrcode', text: `https://sat.sef.sc.gov.br/nfce/consulta?p=${chave}|2|1|1|DEMO`, scale: 4 });
	const fmt = c.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
	const moeda = valor.toFixed(2).replace('.', ',');
	const linhas = [nome.toUpperCase().slice(0, 34), `CNPJ: ${fmt}`, 'Documento Auxiliar da NFC-e', '', '001 FRETE DE RETORNO      1   ' + moeda, '',
		`VALOR TOTAL R$            ${moeda}`, 'FORMA PAGAMENTO     PIX', `VALOR PAGO R$             ${moeda}`, '', `NFC-e n ${String(numero).padStart(9, '0')} Serie 001`, `Emissao ${d}/${m}/${a} 10:12:40`];
	const esc = (t) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;');
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="680" height="${linhas.length * 34 + 380}"><rect width="100%" height="100%" fill="#fbfaf5"/>${linhas.map((l, i) => `<text x="30" y="${50 + i * 34}" font-family="Courier New, monospace" font-size="23" fill="#222">${esc(l)}</text>`).join('')}</svg>`;
	const base = await sharp(Buffer.from(svg)).png().toBuffer();
	const jpg = await sharp(base).composite([{ input: qr, top: linhas.length * 34 + 60, left: 210 }]).jpeg({ quality: 82 }).toBuffer();
	return `data:image/jpeg;base64,${jpg.toString('base64')}`;
}

const temVinculos = async () => !!(await u.sql(`SHOW COLUMNS FROM ${u.T('financeiro', 'ct_pagar')} LIKE 'RETRABALHO_ID'`)).length;

/** Compras e contas a pagar vinculadas aos retrabalhos (só o demo): apagadas antes de refazer. */
async function limparVinculos(ids) {
	const T = u.T;
	const apagar = async (banco, tabela, lista, filhas = []) => {
		if (!lista.length) return;
		for (const [t, campo] of filhas) await u.sql(`DELETE FROM ${T('principal', t)} WHERE ${campo} IN (?)`, [lista]);
		await u.sql(`DELETE FROM ${T(banco, tabela)} WHERE CODIGO IN (?)`, [lista]);
		await u.sql(`DELETE FROM ${T('xlog', 'log_alteracao')} WHERE TABELA = ? AND REGISTRO_ID IN (?)`, [tabela, lista.map(String)]).catch(() => {});
	};
	const codigos = async (banco, tabela, extra = '') => (await u.sql(`SELECT CODIGO c FROM ${T(banco, tabela)} WHERE RETRABALHO_ID IN (?)${extra}`, [ids])).map((l) => l.c);
	const solic = await codigos('principal', 'solic_compra');
	if (solic.length) await u.sql(`DELETE FROM ${T('principal', 'solic_compra_vinculo')} WHERE TIPO = 'P' AND SOLICITACAO IN (?)`, [solic]);
	await apagar('principal', 'solic_compra', solic);
	await apagar('principal', 'solic_servico', await codigos('principal', 'solic_servico'));
	await apagar('principal', 'cad_comp', await codigos('principal', 'cad_comp'), [['pro_comp', 'ORDEM'], ['ser_comp', 'ORDEM'], ['par_comp', 'ORDEM']]);
	await apagar('financeiro', 'ct_pagar', await codigos('financeiro', 'ct_pagar', ' AND IFNULL(VALOR_PAGO, 0) = 0'));
}

/**
 * Compras e pagamentos vinculados ao retrabalho (scripts_banco/script_retrabalho_vinculos.sql): solicitação de produto e
 * de serviço, orçamento que recebe o retrabalho da solicitação e um título a pagar ("Outros gastos vinculados").
 */
async function vinculos(retrabalho) {
	const T = u.T;
	const [prod] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_prod')} WHERE ATIVO <> 'N' AND IFNULL(GRADE, 0) = 0 AND DESCRICAO LIKE 'Bucha de nylon%' ORDER BY CODIGO LIMIT 1`);
	const [forn] = await u.sql(`SELECT CODIGO c FROM ${T('publico', 'cad_forn')} WHERE NOME_FANTASIA LIKE 'Ferragens%' ORDER BY CODIGO LIMIT 1`);
	const [plano] = await u.sql(`SELECT CENTRO_CUSTO c, TIPO_PAGAMENTO t FROM ${T('financeiro', 'ct_pagar')} WHERE TIPO_PAGAMENTO > 0 AND CENTRO_CUSTO > 0 ORDER BY CODIGO LIMIT 1`);
	const solic = await u.api('POST', '/solicitacoes_compra/', { filial: 1, solicitante: 1, retrabalho_id: retrabalho, itens: [
		{ tipo: 'P', produto: prod.c, quantidade: 4, data_expec_receb: u.dia(6), observacao: 'Fixação dos novos suportes da fachada' },
		{ tipo: 'S', servico: 0, descricao_livre: 'Locação de plataforma elevatória', quantidade: 2, unidade: 'DIA', escopo: 'Plataforma de 12 metros com operador, para reposicionar os suportes', local_execucao: 'Campinas/SP' },
	] });
	const orcamento = (await u.api('POST', '/orcamentos_compra/', {
		filial: 1, fornecedor: forn.c, comprador: 1, setor: 1, forma_pagamento: 1, primeiro_pgto: 28, intervalo_pgto: 30, tipo_recebimento: plano.t, tipo_frete: 'S', data_recebimento: u.dia(6),
		itens: [{ produto: prod.c, item_unidade: 1, quantidade: 4, unitario: 39, desconto: 0 }], servicos: [], parcelas: [{ vencimento: u.dia(28), valor: 156 }],
	})).codigo;
	await u.api('POST', '/solicitacoes_compra/vinculo', { chave: solic.chaves[0], orcamento });
	const titulo = (await u.api('POST', '/contas_pagar/', {
		filial: 1, fornecedor: forn.c, documento: '7741', parcela: 1, valor: 268.4, vencimento: u.dia(20), data_lancamento: u.dia(0), tipo_pagamento: plano.t,
		competencia: u.dia(20).split('-').slice(0, 2).reverse().join('/'), centro_custo: plano.c, depart: 0, historico: 'Suportes novos da fachada', retrabalho_id: retrabalho,
	})).codigo;
	return { solicitacoes: solic.chaves, orcamento, titulo };
}

async function limpar() {
	const T = u.T;
	if (!(await u.existeTabela('principal', 'retrabalho'))) return;
	// Títulos a pagar gerados pela aprovação das despesas (histórico "Retrabalho N - despesa M: ...")
	if (await u.existeTabela('principal', 'retrabalho_despesa')) {
		const titulos = (await u.sql(`SELECT d.TITULO t FROM ${T('principal', 'retrabalho_despesa')} d JOIN ${T('principal', 'retrabalho')} r ON r.CODIGO = d.RETRABALHO
			WHERE d.TITULO IS NOT NULL AND (r.ID_ORIGEM LIKE 'PLAN-%' OR r.PEDIDO IN (SELECT CODIGO FROM ${T('principal', 'cad_orca')} WHERE ID_INTERNA LIKE 'PVC-2%' OR ID_INTERNA LIKE 'OPD-10%'))`)).map((l) => l.t);
		if (titulos.length) {
			await u.sql(`DELETE FROM ${T('financeiro', 'ct_pagar')} WHERE CODIGO IN (?) AND IFNULL(VALOR_PAGO, 0) = 0`, [titulos]);
			await u.sql(`DELETE FROM ${T('xlog', 'log_alteracao')} WHERE TABELA = 'ct_pagar' AND REGISTRO_ID IN (?)`, [titulos.map(String)]).catch(() => {});
		}
	}
	const pedidos = (await u.sql(`SELECT CODIGO c FROM ${T('principal', 'cad_orca')} WHERE ID_INTERNA LIKE 'PVC-2%' OR ID_INTERNA LIKE 'OPD-10%'`)).map((l) => l.c);
	const registros = await u.sql(`SELECT CODIGO c, OP_RETRABALHO op FROM ${T('principal', 'retrabalho')} WHERE ID_ORIGEM LIKE 'PLAN-%' OR DESCRICAO = ?${pedidos.length ? ' OR PEDIDO IN (?)' : ''}`, pedidos.length ? [DESCRICAO_PORTAO, pedidos] : [DESCRICAO_PORTAO]);
	const ops = [...new Set([
		...registros.map((l) => l.op).filter(Boolean),
		...(await u.sql(`SELECT CODIGO c FROM ${T('producao', 'producoes')} WHERE LOTE LIKE 'RET-%'`)).map((l) => l.c),
	])];
	if (registros.length) {
		const ids = registros.map((l) => l.c);
		if (await temVinculos()) await limparVinculos(ids);
		if (await u.existeTabela('principal', 'retrabalho_termo')) await u.sql(`DELETE FROM ${T('principal', 'retrabalho_termo')} WHERE RETRABALHO IN (?)`, [ids]);
		if (await u.existeTabela('principal', 'retrabalho_despesa')) {
			const despesas = (await u.sql(`SELECT ID i FROM ${T('principal', 'retrabalho_despesa')} WHERE RETRABALHO IN (?)`, [ids])).map((l) => String(l.i));
			if (despesas.length) await u.sql(`DELETE FROM ${T('xlog', 'log_alteracao')} WHERE TABELA = 'retrabalho_despesa' AND REGISTRO_ID IN (?)`, [despesas]).catch(() => {});
			await u.sql(`DELETE FROM ${T('principal', 'retrabalho_anexo')} WHERE RETRABALHO IN (?)`, [ids]);
			await u.sql(`DELETE FROM ${T('principal', 'retrabalho_despesa')} WHERE RETRABALHO IN (?)`, [ids]);
		}
		await u.sql(`DELETE FROM ${T('principal', 'retrabalho_anexo')} WHERE RETRABALHO IN (?)`, [ids]);
		await u.sql(`DELETE FROM ${T('principal', 'retrabalho')} WHERE CODIGO IN (?)`, [ids]);
		await u.sql(`DELETE FROM ${T('xlog', 'log_alteracao')} WHERE TABELA = 'retrabalho' AND REGISTRO_ID IN (?)`, [ids.map(String)]).catch(() => {});
		// Numeração volta ao menor livre (o MySQL ajusta para o maior código + 1): os prints mostram números baixos
		for (const t of ['retrabalho', 'retrabalho_anexo', 'retrabalho_termo', 'retrabalho_despesa']) await u.sql(`ALTER TABLE ${T('principal', t)} AUTO_INCREMENT = 1`).catch(() => {});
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
	});
	r.letreiro = await criar({
		pedido: pedidos['PVC-201'], item: 3, data_abertura: u.dia(-9), data_ocorrencia: u.dia(-10), classificacao: classes['Transporte'],
		descricao: 'Letreiro chegou com duas letras soltas por falta de calço na carga.', situacao: 'P',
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
		descricao: 'Medida do vão 15 cm menor que a do projeto aprovado: refazer as travessas do pórtico.',
	});
	r.placa = await criar({
		pedido: pedidos['PVC-202'], item: 3, data_abertura: u.dia(-5), data_ocorrencia: u.dia(-6), classificacao: classes['Comercial'],
		descricao: 'Texto da placa aprovado pelo cliente com o telefone antigo da loja.', situacao: 'P',
	});
	r.antigo = await criar({
		pedido: pedidos['PVC-206'], item: 1, data_abertura: u.dia(-45), data_ocorrencia: u.dia(-46), classificacao: classes['Produção'],
		descricao: 'Bolha na película do ACM percebida na conferência final.', situacao: 'R', data_resolucao: u.dia(-40),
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

	// Portão com subproduto fabricado (quadro soldado): sem OP de retrabalho, para escolher o item na engenharia
	const [opPortao] = await u.sql(`SELECT o.CODIGO c FROM ${T('producao', 'producoes')} o JOIN ${T('publico', 'cad_prod')} p ON p.CODIGO = o.PRODUTO
		WHERE p.DESCRICAO LIKE 'Portão basculante%' AND o.SITUACAO = 'A' ORDER BY o.CODIGO LIMIT 1`);
	if (opPortao) r.portao = await criar({ op: opPortao.c, data_abertura: u.dia(0), data_ocorrencia: u.dia(-1), classificacao: classes['Produção'], descricao: DESCRICAO_PORTAO });

	// Pedido da serralheria ligado a um projeto com movimento financeiro: custos completos no Painel do projeto
	await u.sql(`UPDATE ${T('principal', 'cad_orca')} SET ID_PROJETO = (SELECT MAX(ID_PROJETO) FROM ${T('publico', 'projeto')} WHERE DESCRICAO LIKE '%Sarandi%')
		WHERE CODIGO = ? AND IFNULL(ID_PROJETO, 0) = 0`, [pedidos['OPD-101']]);

	// Despesas: lançadas sem financeiro; aprovar gera o título a pagar (plano, centro e vencimento só na aprovação)
	const despesas = {};
	if (await u.existeTabela('principal', 'retrabalho_despesa')) {
		const [forn] = await u.sql(`SELECT CODIGO c, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL) n, CNPJ cnpj FROM ${T('publico', 'cad_forn')} WHERE ATIVO <> 'N' AND CNPJ <> '' ORDER BY CODIGO LIMIT 1`);
		const [transp] = await u.sql(`SELECT CODIGO c, COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL) n, CNPJ cnpj FROM ${T('publico', 'cad_forn')} WHERE ATIVO <> 'N' AND CNPJ <> '' AND CODIGO <> ? ORDER BY CODIGO LIMIT 1`, [forn ? forn.c : 0]);
		const [plano] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'plano_financeiro')} WHERE ATIVO <> 'N' ORDER BY CODIGO DESC LIMIT 1`);
		const [centro] = await u.sql(`SELECT CODIGO c FROM ${T('principal', 'centro_custo')} WHERE ATIVO <> 'N' ORDER BY CODIGO LIMIT 1`);
		const lancar = async (ret, dados) => (await u.api('POST', `/retrabalho/${ret}/despesas`, dados)).data.id;
		despesas.diaria = await lancar(r.fachada, { data: u.dia(-15), descricao: 'Diária da equipe de instalação', valor: '420,00', fornecedor: forn && forn.c, documento: '1187', origem: 'A' });
		despesas.pelicula = await lancar(r.antigo, { data: u.dia(-43), descricao: 'Película nova para o ACM', valor: '60,00', fornecedor: forn && forn.c, documento: '903' });
		if (plano && centro) {
			await u.api('POST', '/retrabalho/despesas/aprovar', { ids: [despesas.diaria, despesas.pelicula], vencimento: u.dia(10), plano: plano.c, centro: centro.c });
		}
		// Frete com o cupom fictício (o fornecedor sai da leitura do QR) e visita técnica sem fornecedor: aguardando aprovação
		const cupom = transp ? await cupomFicticio({ nome: transp.n, cnpj: transp.cnpj, valor: 180, data: u.dia(-8), numero: 4321 }) : null;
		const lido = cupom ? await u.api('POST', '/retrabalho/despesas/ler_comprovante', { arquivo: { nome: 'cupom-frete.jpg', conteudo: cupom } }, { tolerar: true }) : null;
		const sug = (lido && lido.sugestao) || {};
		despesas.frete = await lancar(r.letreiro, {
			data: sug.data || u.dia(-8), descricao: 'Frete de retorno do letreiro', valor: sug.valor || '180,00', fornecedor: sug.fornecedor || (transp && transp.c),
			documento: sug.documento || '4321', origem: 'A', leitura: lido && lido.sugestao ? lido.sugestao : undefined,
			...(cupom ? { comprovante: { nome: 'cupom-frete.jpg', conteudo: cupom } } : {}),
		});
		despesas.visita = await lancar(r.portico, { data: u.dia(-1), descricao: 'Nova visita técnica para medir o vão', valor: '95,00' });
		despesas.pedagio = await lancar(r.grade, { data: u.dia(-6), descricao: 'Pedágio da entrega', valor: '12,40' });
		await u.api('POST', '/retrabalho/despesas/recusar', { ids: [despesas.pedagio], motivo: 'Sem comprovante do pedágio' });
	} else if (ctx) ctx.avisos.push('Retrabalhos: aplique scripts_banco/script_retrabalho_despesas.sql no demo (despesas ignoradas).');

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

	if (await temVinculos()) await vinculos(r.fachada);
	else if (ctx) ctx.avisos.push('Retrabalhos: aplique scripts_banco/script_retrabalho_vinculos.sql no demo (vínculos ignorados).');

	if (ctx && ctx.contagem) ctx.contagem.retrabalhos = `${Object.keys(r).length + importados.resumo.incluidos} retrabalhos, OPs de retrabalho ${opGrade} e ${opPorta}`;
	return { retrabalhos: r, ops: [opGrade, opPorta], importacao: importados.resumo, termos, despesas };
}

module.exports = { gerar, limpar, vinculos, limparVinculos };

if (require.main === module) {
	gerar().then((r) => console.log('Retrabalhos:', JSON.stringify(r))).then(() => u.fechar()).catch(async (e) => { console.error(e); await u.fechar(); process.exit(1); });
}
