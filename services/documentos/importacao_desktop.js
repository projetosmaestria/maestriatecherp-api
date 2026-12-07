const html = require('./html_seguro');
const catalogo = require('./catalogo');
const ROTULOS = require('./marcadores_desktop.json');

/*
 * Modelos de documentos: importação dos modelos HTML do SAX desktop (publico.config_impressao, FORMATO 'H').
 *
 * No desktop (_Shared/CadConfigImpressao.pas, VENDAS/controller/uFuncoesImpressaoOrcamento.pas e o motor EncSubst em
 * _Shared/DADOS.pas):
 *   - o texto é gravado em latin1 com " trocado por ¤ e \ por ¥;
 *   - »XX[nnn] é um marcador (código de 2 a 4 caracteres, alguns com acento; nnn = largura, [000] = o valor como está);
 *     o MESMO código muda de sentido conforme a lista do tipo do documento: LIST_OUTROS (C, DV, OC, OV, PC) e LIST_OS
 *     (OS, PV, LT) — ex.: S0 é "Código do solicitante" em OUTROS e "Série do produto" em OS;
 *   - uma linha só com »»[PROD] (ou [SERV], [PARC]...) faz a LINHA SEGUINTE do HTML se repetir para cada produto
 *     (serviço, parcela...);
 *   - na OS, »»[CHEC] + linha do check-list + »»[ITEN] + linha do item: para cada check-list, a linha dele e, abaixo, uma
 *     linha para cada item marcado.
 *
 * Aqui: o marcador vira a variável com nome ({{cliente.nome}}), a repetição vira data-repetir="itens" no <tr> da linha
 * seguinte (ou num <div> em volta dela) — o check-list com itens vira <tbody data-repetir="checklists"> com a linha do
 * item marcada data-repetir="checklist_itens" (ou <div>s, fora de tabela) — e o que não tem tradução fica marcado para revisão
 * (<span class="doc-revisar" data-revisar="»XX[000]">), aparece em amarelo no editor e não sai no documento.
 * A largura fixa ([nnn] diferente de 000) não vale no HTML do SAX Web e é ignorada (aviso).
 */

const LISTA_DO_TIPO_DOC = { C: 'OUTROS', DV: 'OUTROS', OC: 'OUTROS', OV: 'OUTROS', PC: 'OUTROS', OS: 'OS', PV: 'OS', LT: 'OS' };

// Repetições do desktop com equivalente na web
const REPETICOES = { PROD: 'itens', SERV: 'servicos', PARC: 'parcelas', CHEC: 'checklists', GRAD: 'grades', CONT: 'contatos', SOCIO: 'socios' };
const NOMES_REPETICAO = {
	VEND: 'vendedores', COMP: 'composição do produto', SUBP: 'subprodutos', ITEN: 'itens do check-list', PARCS: 'parcelas de serviço',
	CONT: 'contatos do cliente', GRAD: 'grades', SOCIO: 'sócios', CHEC: 'check-lists',
};

// Marcadores com o mesmo sentido nas duas listas (fora das repetições)
const COMUNS = {
	A0: 'cliente.codigo', A1: 'cliente.nome', A2: 'cliente.apelido', Y0: 'cliente.data_nascimento', Y1: 'cliente.pai', Y2: 'cliente.mae',
	A3: 'cliente.endereco', A4: 'cliente.bairro', A5: 'cliente.cep', A6: 'cliente.cidade', A7: 'cliente.uf',
	U1: 'entrega.endereco', U2: 'entrega.bairro', U3: 'entrega.cep', U4: 'entrega.cidade', U5: 'entrega.uf',
	A8: 'cliente.documento', A9: 'cliente.rg_ie', B0: 'cliente.telefone', B1: 'cliente.telefone_residencial', B2: 'cliente.celular', I6: 'cliente.email',
	// Vendedor (fora da repetição [VEND], o desktop usa o vendedor do documento)
	B9: 'vendedor.codigo', C0: 'vendedor.nome', C1: 'vendedor.apelido', C2: 'vendedor.telefone', C3: 'vendedor.celular', C4: 'vendedor.email',
	E5: 'documento.forma_pagamento',
	// Transportadora do documento (sem ela, "O MESMO")
	F8: 'transportadora.nome', FF1: 'transportadora.endereco', FF2: 'transportadora.numero', FF3: 'transportadora.complemento', FF4: 'transportadora.bairro',
	FF5: 'transportadora.cidade', FF6: 'transportadora.uf', FF7: 'transportadora.cep', FF8: 'transportadora.telefone', FF9: 'transportadora.celular',
	// Orçamento/pedido
	F0: 'documento.numero', P0: 'documento.id_interna', V8: 'documento.data_cadastro', V9: 'documento.hora_cadastro', F1: 'documento.data_emissao',
	I7: 'documento.hora_cadastro', I8: 'documento.previsao_entrega', Q2: 'entrega.informacoes', V5: 'contrato.inicio_vigencia', V6: 'contrato.fim_vigencia',
	F3: 'documento.contato', Z6: 'contrato.representante_nome', Z7: 'contrato.representante_cpf', Z8: 'contrato.representante_rg',
	Y5: 'contrato.testemunha1_nome', Z2: 'contrato.testemunha1_cpf', Z3: 'contrato.testemunha1_rg', Y6: 'contrato.testemunha2_nome', Z4: 'contrato.testemunha2_cpf',
	Z5: 'contrato.testemunha2_rg', F4: 'documento.observacoes', N9: 'documento.observacoes_2', F6: 'documento.validade', F7: 'documento.tipo_frete',
	L1: 'totais.ipi', À7: 'totais.icms_st', Á0: 'totais.iss', G2: 'totais.outras_despesas', G3: 'totais.frete', Á2: 'totais.seguro',
	O9: 'totais.quantidade_produtos', G4: 'totais.produtos_bruto', G5: 'totais.servicos_bruto', G6: 'totais.desconto_produtos', G8: 'totais.desconto_servicos',
	O3: 'totais.produtos', O4: 'totais.servicos', H0: 'totais.descontos', H1: 'totais.percentual_descontos', H3: 'totais.geral_bruto', H2: 'totais.geral',
	Z9: 'totais.geral_extenso',
	// Empresa
	H4: 'empresa.razao_social', H5: 'empresa.nome_fantasia', H6: 'empresa.endereco', H7: 'empresa.bairro', H8: 'empresa.cep', H9: 'empresa.cidade',
	I0: 'empresa.uf', À3: 'empresa.cnpj', À4: 'empresa.inscricao_estadual', I1: 'empresa.telefone', I2: 'empresa.fax', I3: 'empresa.email', U0: 'empresa.logo',
	// Usuário e outros
	J1: 'usuario.nome', J2: 'usuario.apelido', K0: 'usuario.email', I4: 'documento.data_hoje', I5: 'documento.data_hoje_extenso', W5: 'documento.hora_hoje',
};
// Só na lista LIST_OUTROS (C, DV, OC, OV, PC)
const SO_OUTROS = {
	GG2: 'documento.setor', GG1: 'documento.setor_codigo', E11: 'totais.parcelas', CX8: 'totais.parcelas_extenso', Í0: 'contrato.dias_vigencia', CX0: 'documento.tipo_pedido',
	CX1: 'contrato.valor_parcela', CX2: 'contrato.valor_parcela_extenso', CX3: 'contrato.meses_vigencia', CX4: 'contrato.meses_vigencia_extenso',
	W11: 'documento.status',
	// Garantia da OS (lista de outros documentos)
	Í4: 'os.data_garantia', Í5: 'os.dias_garantia',
};
// Só na lista LIST_OS (OS, PV, LT)
const SO_OS = {
	P9: 'documento.data_aprovacao', AA0: 'documento.setor',
	// Ordem de serviço (uFuncoesImpressaoOrcamento.pas: »R0–»R9, »S0–»S2, »T1, »T2, »T10–»T16 e o técnico »ZZ/»YY/»WW)
	R0: 'os.hora_aprovacao', R1: 'os.data_inicio', R2: 'os.hora_inicio', R3: 'os.data_termino', R4: 'os.hora_termino',
	R5: 'os.tipo_codigo', R6: 'os.tipo', R7: 'os.local', R8: 'equipamento.codigo', R9: 'equipamento.descricao',
	S0: 'equipamento.serie', S1: 'os.nf_entrada', S2: 'os.pedido_compra', T1: 'equipamento.patrimonio',
	T10: 'equipamento.modelo', T11: 'equipamento.voltagem', T12: 'equipamento.cor', T13: 'equipamento.acessorio',
	T14: 'equipamento.observacao_cliente', T15: 'equipamento.observacao_oficina', T16: 'equipamento.defeito',
	ZZ: 'os.tecnico_execucao_codigo', YY: 'os.tecnico_execucao', WW: 'os.tecnico_execucao_apelido',
	// Lote do produto locado atendido na OS (no pedido o desktop imprime vazio)
	T2: 'os.lote',
};
// Na ordem de serviço os campos de observação são "Defeito" e "Solução" (mesmos dados de documento.observacoes/_2)
const SO_OS_ORDEM = { F4: 'os.defeito', N9: 'os.solucao' };

// Dentro da linha repetida (o mesmo código pode ter outro sentido fora dela)
const NA_REPETICAO = {
	itens: {
		C5: 'item.sequencia', C6: 'item.codigo', C9: 'item.descricao', W1: 'item.complemento', K2: 'item.marca', P6: 'item.ncm', O5: 'item.unidade',
		D1: 'item.quantidade', D2: 'item.unitario', O1: 'item.desconto', O2: 'item.unitario_liquido', D3: 'item.total_bruto', N2: 'item.desconto',
		N4: 'item.total', N3: 'item.percentual_desconto', X0: 'item.referencia',
		C7: 'item.codigo_barras', C8: 'item.identificacao_1', Á4: 'item.identificacao_2', Q1: 'item.ipi', N5: 'item.percentual_ipi',
		Á5: 'item.icms_st_unitario', Í7: 'item.icms_st', V3: 'item.total_tributos', D4: 'item.aprovado', Ê7: 'item.estoque',
	},
	servicos: {
		D5: 'servico.sequencia', D6: 'servico.codigo', D7: 'servico.descricao', V4: 'servico.complemento', E1: 'servico.quantidade', E2: 'servico.unitario',
		E3: 'servico.total_bruto', N6: 'servico.desconto', N7: 'servico.percentual_desconto', N8: 'servico.total',
		D8: 'servico.grupo', E4: 'servico.aprovado',
	},
	parcelas: { E6: 'parcela.numero', E7: 'parcela.valor', E8: 'parcela.vencimento', E9: 'parcela.tipo_recebimento', E10: 'parcela.dias', ZU: 'parcela.dias' },
	checklists: { S3: 'checklist.codigo', S4: 'checklist.descricao', Q9: 'checklist.itens' },
	checklist_itens: { S5: 'checklist_item.codigo', S6: 'checklist_item.descricao' },
	grades: {
		M1: 'grade.sequencia', M2: 'grade.codigo', M3: 'grade.referencia', M4: 'grade.descricao', T5: 'grade.descricao_reduzida', T6: 'grade.aplicacao',
		K1: 'grade.marca', P4: 'grade.ncm', M6: 'grade.unidade', M7: 'grade.quantidade', M8: 'grade.unitario', M9: 'grade.desconto_unitario',
		N0: 'grade.unitario_liquido', N1: 'grade.total_bruto', O0: 'grade.desconto', O6: 'grade.total', O7: 'grade.percentual_desconto',
	},
	contatos: {
		A20: 'contato.nome', A21: 'contato.data_nascimento', A22: 'contato.telefone', A23: 'contato.ramal', A24: 'contato.fax', A25: 'contato.celular',
		A26: 'contato.email', A27: 'contato.observacoes', A28: 'contato.endereco', A29: 'contato.numero', A30: 'contato.complemento', A31: 'contato.bairro',
		A32: 'contato.cep', A33: 'contato.cidade', A34: 'contato.uf', A35: 'contato.pais', A36: 'contato.email_endereco', A37: 'contato.cno', A38: 'contato.cni',
	},
	socios: { CX5: 'socio.nome', CX6: 'socio.cpf', CX7: 'socio.quota' },
};
// Na lista LIST_OUTROS, »Ê9 dentro da linha do produto é o "Valor total dos produtos + tributos" do item
const NA_REPETICAO_OUTROS = { itens: { Ê9: 'item.total_tributos' } };
// Escopos das variáveis de lista (item., servico., grade....): fora da linha repetida ficam para revisar
const ESCOPOS_LISTA = new Set(Object.values(catalogo.LISTAS).map((l) => l.escopo));
// Variáveis de lista também valem fora da repetição? Não: fora dela o código fica para revisão.

const MARCADOR = /»([^\s[\]»<>"'&;]{1,4})\[(\d{1,3})\]/g;
const LINHA_REPETICAO = /^\s*»»\[([A-Z]+)\]\s*(.*)$/;

/** Tabela de tradução da lista: { codigo: variavel } (fora das repetições). */
function tabela(lista, tipoWeb) {
	return { ...COMUNS, ...(lista === 'OS' ? SO_OS : SO_OUTROS), ...(tipoWeb === 'ordem_servico' ? SO_OS_ORDEM : {}) };
}

/** HTML gravado pelo desktop → texto normal (¤ → ", ¥ → \). */
function decodificar(texto) {
	return String(texto || '').split('¤').join('"').split('¥').join('\\');
}

/**
 * Converte o HTML do desktop para o editor do SAX Web.
 * Devolve { conteudo, traduzidos, pendentes: [{ marcador, rotulo, vezes }], avisos: [], variaveis: [chaves usadas] }.
 */
function converter(textoDesktop, { tipoDoc, tipoWeb } = {}) {
	const lista = LISTA_DO_TIPO_DOC[tipoDoc] || 'OUTROS';
	const mapa = tabela(lista, tipoWeb);
	const rotulos = ROTULOS[lista] || {};
	const variaveis = tipoWeb ? catalogo.variaveis(tipoWeb) : null;
	const pendentes = new Map();
	const avisos = new Set();
	const usadas = new Set();
	let traduzidos = 0;

	const pendente = (marcador, codigo, motivo) => {
		const p = pendentes.get(marcador) || { marcador, rotulo: rotulos[codigo] || 'Marcador desconhecido', motivo, vezes: 0 };
		p.vezes++;
		pendentes.set(marcador, p);
	};

	const traduzirLinha = (linha, repeticao) => {
		let saida = '';
		let ultimo = 0;
		for (const m of linha.matchAll(MARCADOR)) {
			const [inteiro, codigo, largura] = m;
			const dentroDeMarca = linha.lastIndexOf('<', m.index) > linha.lastIndexOf('>', m.index);
			saida += linha.slice(ultimo, m.index);
			ultimo = m.index + inteiro.length;
			if (Number(largura) > 0) avisos.add('A largura fixa dos marcadores ([010], [040]...) não vale no SAX Web: o valor sai inteiro. Ajuste a largura pelas colunas da tabela.');
			let chave = (repeticao && ((lista === 'OUTROS' && (NA_REPETICAO_OUTROS[repeticao] || {})[codigo]) || NA_REPETICAO[repeticao][codigo])) || mapa[codigo];
			let motivo = '';
			// Variável de lista fora da linha repetida, ou que não existe no tipo do documento: revisar
			if (chave && ESCOPOS_LISTA.has(chave.split('.')[0]) && !repeticao) { motivo = 'fora da linha repetida'; chave = null; }
			if (chave && variaveis && !variaveis[chave]) { motivo = 'não existe neste tipo de documento'; chave = null; }
			if (!chave && repeticao && !motivo) motivo = 'sem equivalente no SAX Web';
			if (chave) {
				traduzidos++;
				usadas.add(chave);
				saida += `{{${chave}}}`;
			} else {
				pendente(inteiro, codigo, motivo || 'sem equivalente no SAX Web');
				saida += dentroDeMarca ? '' : `<span class="doc-revisar" data-revisar="${html.escapar(inteiro)}">${html.escapar(inteiro)}</span>`;
			}
		}
		return saida + linha.slice(ultimo);
	};

	const linhas = decodificar(textoDesktop).split(/\r?\n/);
	const saida = [];
	for (let i = 0; i < linhas.length; i++) {
		const m = LINHA_REPETICAO.exec(linhas[i]);
		if (!m) { saida.push(traduzirLinha(linhas[i], null)); continue; }
		const [, nome, resto] = m;
		const listasDoTipo = tipoWeb ? catalogo.listas(tipoWeb).map((l) => l.chave) : Object.keys(catalogo.LISTAS);
		// Repetição sem equivalente neste tipo (ex.: check-lists fora da OS) fica para revisar
		const repeticao = REPETICOES[nome] && listasDoTipo.includes(REPETICOES[nome]) ? REPETICOES[nome] : null;
		if (resto.trim()) saida.push(traduzirLinha(resto, null));
		let seguinte = i + 1 < linhas.length ? linhas[i + 1] : '';
		i++;
		if (!repeticao) {
			if (nome === 'VEND') avisos.add('A repetição de vendedores (»»[VEND]) virou o vendedor do documento.');
			else {
				pendente(`»»[${nome}]`, nome, `repetição de ${NOMES_REPETICAO[nome] || nome} sem equivalente no SAX Web`);
			}
			saida.push(traduzirLinha(seguinte, null));
			continue;
		}
		// »»[CHEC] + linha do check-list + »»[ITEN] + linha do item (como o desktop lê): o check-list e, dentro dele, uma
		// linha por item marcado
		const itenDepois = repeticao === 'checklists' && i + 2 < linhas.length ? LINHA_REPETICAO.exec(linhas[i + 1]) : null;
		if (itenDepois && itenDepois[1] === 'ITEN' && listasDoTipo.includes('checklist_itens')) {
			const pai = traduzirLinha(seguinte, 'checklists');
			const filha = traduzirLinha(linhas[i + 2], 'checklist_itens');
			if (itenDepois[2].trim()) saida.push(traduzirLinha(itenDepois[2], null));
			const trPai = /<tr\b/i.test(pai);
			const trFilha = /<tr\b/i.test(filha);
			if (trPai && trFilha) saida.push(`<tbody data-repetir="checklists">${pai}\n${filha.replace(/<tr\b/i, '<tr data-repetir="checklist_itens"')}</tbody>`);
			else if (!trPai && !trFilha) saida.push(`<div data-repetir="checklists">${pai}\n<div data-repetir="checklist_itens">${filha}</div></div>`);
			else {
				// Uma linha de tabela e a outra fora dela: não dá para juntar; o check-list se repete e os itens ficam para revisar
				pendente('»»[ITEN]', 'ITEN', 'a linha do check-list e a dos itens precisam estar as duas na tabela (ou as duas fora dela)');
				saida.push(trPai ? pai.replace(/<tr\b/i, '<tr data-repetir="checklists"') : `<div data-repetir="checklists">${pai}</div>`, traduzirLinha(linhas[i + 2], null));
			}
			i += 2;
			continue;
		}
		// »»[CHEC] seguido direto de »»[ITEN]: os itens do check-list saem juntos em {{checklist.itens}}
		const iten = LINHA_REPETICAO.exec(seguinte);
		if (iten && iten[1] === 'ITEN' && i + 1 < linhas.length) {
			pendente('»»[ITEN]', 'ITEN', 'os itens de cada check-list saem juntos na variável "Itens marcados" do check-list');
			seguinte = linhas[i + 1];
			i++;
		}
		seguinte = traduzirLinha(seguinte, repeticao);
		if (/<tr\b/i.test(seguinte)) seguinte = seguinte.replace(/<tr\b/i, `<tr data-repetir="${repeticao}"`);
		else seguinte = `<div data-repetir="${repeticao}">${seguinte}</div>`;
		saida.push(seguinte);
	}

	let texto = saida.join('\n');
	// Logomarca do desktop (arquivo ao lado do HTML gerado: logo.jpg, logo.bmp...) → variável da logomarca
	texto = texto.replace(/(<img\b[^>]*\bsrc\s*=\s*)(["']?)(?!data:|\{\{)[^"'\s>]*logo[^"'\s>]*\2/gi, (x, antes) => { usadas.add('empresa.logo'); return `${antes}"{{empresa.logo}}"`; });

	// Tabelas sem borda no desktop (BORDER ausente ou 0) continuam sem borda (no SAX Web a tabela tem borda por padrão)
	const raiz = html.analisar(texto);
	html.percorrer(raiz, (no) => {
		if (no.tipo !== 'elemento' || no.tag !== 'table') return;
		const borda = Number(no.attrs.border || 0);
		if (!borda && !/border/.test(no.attrs.style || '')) no.attrs.class = `${no.attrs.class ? `${no.attrs.class} ` : ''}doc-sem-borda`;
		delete no.attrs.border;
	});
	return {
		conteudo: html.serializar(raiz).replace(/\n{3,}/g, '\n\n').trim(),
		traduzidos,
		pendentes: [...pendentes.values()],
		avisos: [...avisos],
		variaveis: [...usadas],
		lista,
	};
}

module.exports = { converter, decodificar, tabela, LISTA_DO_TIPO_DOC, REPETICOES, NA_REPETICAO, NA_REPETICAO_OUTROS, COMUNS, SO_OUTROS, SO_OS, SO_OS_ORDEM };
