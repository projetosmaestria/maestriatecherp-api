const crypto = require('crypto');
const { competencia } = require('../regras');
const { simples, digitos, r2 } = require('./leitores');

/*
 * Importação de holerites: regras sem banco (decisões de 22/12/2026, docs/importar_holerites/01_levantamento.md).
 *
 * Situação de cada funcionário do arquivo: importa, substitui (troca o holerite importado antes), desmarcado ou fora
 * (com o motivo). Código sem ligação com o SAX bloqueia a importação inteira.
 */

const TAMANHO_ARQUIVO = 10 * 1024 * 1024;
const EXISTENTES = ['pular', 'substituir'];
/** Importação do 13º, como `observacao` grava (o nome do arquivo não tem barra, então não confunde). */
const ehDecimo = (obs) => /13º salário \d{2}\/\d{4}\)/.test(String(obs || ''));
/** Holerite que veio de importação, da web ou do desktop (o Domínio do desktop não deixava marca). */
const ehImportado = (observacao) => /^(Importação da Planilha|Planilha Questor)/i.test(String(observacao || '').trim());
/** Código da folha para comparar: "0005" = "5". */
const chaveCodigo = (v) => { const t = simples(v); return /^\d+$/.test(t) ? String(BigInt(t)) : t; };
const inteiros = (v) => [...new Set((Array.isArray(v) ? v : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];

/** Lê o corpo do pedido. Devolve { pedido, problemas }. */
function lerPedido(corpo) {
	const c = corpo && typeof corpo === 'object' ? corpo : {};
	const problemas = [];
	const arquivo = c.arquivo && typeof c.arquivo === 'object' ? c.arquivo : {};
	const pedido = {
		sistema: Number(c.sistema) || 0, competencia: competencia(c.competencia), decimo: c.decimo === true || c.decimo === 'S',
		existentes: c.existentes === undefined || c.existentes === '' ? 'pular' : String(c.existentes),
		desmarcados: inteiros(c.desmarcados),
		funcionarios: Object.fromEntries(Object.entries(c.funcionarios && typeof c.funcionarios === 'object' ? c.funcionarios : {})
			.map(([n, f]) => [Number(n), Number(f)]).filter(([n, f]) => Number.isInteger(n) && n > 0 && Number.isInteger(f) && f > 0)),
		// Só o nome, sem caminho e sem caracteres de controle
		nome: String(arquivo.nome || '').split(/[\\/]/).pop().replace(/[^\p{L}\p{N} ._()-]/gu, '').trim() || 'arquivo',
		conteudo: null,
	};
	if (!pedido.sistema) problemas.push('Escolha o sistema de folha.');
	if (!pedido.competencia) problemas.push('Informe a competência (mês e ano).');
	if (!EXISTENTES.includes(pedido.existentes)) problemas.push('Holerites que já existem: opção inválida.');
	const base64 = typeof arquivo.conteudo === 'string' ? arquivo.conteudo.replace(/^data:[^,]*,/, '') : '';
	if (!base64) problemas.push('Escolha o arquivo da folha.');
	else if (base64.length > TAMANHO_ARQUIVO * 1.4) problemas.push('O arquivo passa de 10 MB.');
	else pedido.conteudo = Buffer.from(base64, 'base64');
	return { pedido, problemas };
}

const palavras = (nome) => simples(nome).replace(/[^A-Z0-9 ]/g, ' ').split(' ').filter((p) => p.length > 2);

/** Até 3 colaboradores com nome parecido: mesmo primeiro nome e pelo menos mais uma palavra igual. Os ativos primeiro. */
function sugestoes(nome, colaboradores) {
	const alvo = palavras(nome);
	if (!alvo.length) return [];
	return colaboradores.map((c) => {
		const dele = palavras(c.nome);
		const iguais = alvo.filter((p) => dele.includes(p)).length;
		return { c, nota: dele[0] === alvo[0] && (iguais >= 2 || (alvo.length === 1 && dele.length === 1)) ? iguais / Math.max(alvo.length, dele.length) : 0 };
	}).filter((x) => x.nota > 0).sort((a, z) => z.nota - a.nota || (a.c.ativo === z.c.ativo ? a.c.codigo - z.c.codigo : a.c.ativo ? -1 : 1))
		.slice(0, 3).map(({ c }) => ({ codigo: c.codigo, nome: c.nome, ativo: c.ativo }));
}

/** Índices dos colaboradores por CPF e por registro + CTPS + série. */
function indexar(colaboradores) {
	const porCpf = new Map();
	const porRegistro = new Map();
	const por = (m, k, c) => { if (!m.has(k)) m.set(k, []); m.get(k).push(c); };
	const porCodigo = new Map();
	for (const c of colaboradores) {
		porCodigo.set(c.codigo, c);
		if (digitos(c.cpf).length === 11) por(porCpf, digitos(c.cpf), c);
		if (chaveCodigo(c.registro)) por(porRegistro, [c.registro, c.ctps, c.serie].map(chaveCodigo).join('|'), c);
	}
	return { porCpf, porRegistro, porCodigo, lista: colaboradores };
}

/**
 * Colaborador da pessoa do arquivo: o escolhido na tela ou o achado por CPF (Pholha e Questor) ou por registro, CTPS e
 * série (Domínio). Devolve { colaborador, motivo, sugestoes, escolhido }. Nome parecido é só sugestão.
 */
function localizar(pessoa, layout, indice, escolhido) {
	if (escolhido) {
		const c = indice.porCodigo.get(escolhido);
		return c ? { colaborador: c, escolhido: true } : { colaborador: null, motivo: `Colaborador ${escolhido} não encontrado.`, sugestoes: [] };
	}
	const achados = layout === 'dominio'
		? (pessoa.registro ? indice.porRegistro.get([pessoa.registro, pessoa.ctps, pessoa.serie].map(chaveCodigo).join('|')) || [] : [])
		: (pessoa.cpf ? indice.porCpf.get(pessoa.cpf) || [] : []);
	const ativos = achados.filter((c) => c.ativo);
	const unico = achados.length === 1 ? achados[0] : ativos.length === 1 ? ativos[0] : null;
	if (unico) return { colaborador: unico, escolhido: false };
	if (achados.length) {
		return { colaborador: null, motivo: `${achados.length} colaboradores têm ${layout === 'dominio' ? 'este registro e esta CTPS' : 'este CPF'}. Escolha qual é.`,
			sugestoes: achados.slice(0, 5).map((c) => ({ codigo: c.codigo, nome: c.nome, ativo: c.ativo })) };
	}
	const falta = layout === 'dominio' ? 'com este registro, CTPS e série' : pessoa.cpf ? 'com este CPF' : '(o arquivo não traz o CPF)';
	return { colaborador: null, motivo: `Funcionário não encontrado ${falta}.`, sugestoes: sugestoes(pessoa.nome, indice.lista) };
}

/**
 * Liga os códigos do arquivo aos vencimentos/descontos do SAX. `referencias`: [{ codigo, evento, descricao, tipo }] do
 * sistema. `genericos` (Questor): { V, D }, os vencimentos/descontos que recebem os totais.
 */
function ligarEventos(pessoas, referencias, genericos = null) {
	const exato = new Map();
	const normal = new Map();
	for (const r of referencias) {
		if (!exato.has(simples(r.codigo))) exato.set(simples(r.codigo), r);
		if (!normal.has(chaveCodigo(r.codigo))) normal.set(chaveCodigo(r.codigo), r);
	}
	const pendentes = new Map();
	for (const p of pessoas) {
		p.itens = [];
		p.sem_ligacao = [];
		for (const e of p.eventos) {
			const ref = genericos ? genericos[e.tipo] : exato.get(simples(e.codigo)) || normal.get(chaveCodigo(e.codigo));
			const problema = !ref ? 'sem_ligacao' : e.tipo && e.tipo !== ref.tipo ? 'tipo_diferente' : null;
			if (problema) {
				const chave = `${problema}|${e.codigo}|${e.tipo || ''}`;
				if (!pendentes.has(chave)) pendentes.set(chave, { codigo: e.codigo, descricao: e.descricao, tipo: e.tipo, problema, evento: ref ? `${ref.evento} - ${ref.descricao}` : null, funcionarios: 0, chave });
				pendentes.get(chave).funcionarios += 1;
				p.sem_ligacao.push(chave);
			}
			const tipo = e.tipo || (ref ? ref.tipo : 'V');
			// Dois códigos da folha podem ir para o mesmo vencimento/desconto: ficam em linhas separadas, como no arquivo
			p.itens.push({ codigo: e.codigo, descricao: e.descricao, evento: ref && !problema ? ref.evento : null, evento_nome: ref ? ref.descricao : null, vencimento: tipo === 'V' ? e.valor : 0, desconto: tipo === 'D' ? e.valor : 0 });
		}
	}
	return [...pendentes.values()];
}

/** Motivo para a pessoa ficar de fora, ou null. */
function motivoDeFora(p, { existentes, decimo, modo }) {
	if (p.problemas.length) return p.problemas.slice(0, 3).join(' ');
	if (!p.itens.length) return 'Sem vencimentos nem descontos nesta competência.';
	if (p.liquido < 0) return 'O valor líquido fica negativo.';
	if (p.liquido_arquivo !== null && Math.abs(p.liquido_arquivo - p.liquido) > 0.005) {
		return `O líquido do arquivo (${p.liquido_arquivo.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}) é diferente de vencimentos menos descontos.`;
	}
	if (!p.colaborador) return p.motivo_funcionario;
	const jaTem = existentes.filter((h) => h.funcionario === p.colaborador.codigo && ehDecimo(h.observacao) === decimo);
	const pago = jaTem.find((h) => h.titulo > 0);
	if (pago) return `O holerite ${pago.codigo} desta competência já gerou o pagamento.`;
	const digitado = jaTem.find((h) => !ehImportado(h.observacao));
	if (digitado) return `Já existe o holerite ${digitado.codigo}, digitado à mão, nesta competência.`;
	if (jaTem.length && modo === 'pular') return `Já existe o holerite ${jaTem[0].codigo}, importado antes, nesta competência.`;
	p.substitui = jaTem.map((h) => h.codigo);
	return null;
}

/** Decide a situação de cada pessoa. Recebe as pessoas já com `itens` (ligarEventos) e completa cada uma. */
function decidir({ pessoas, layout, indice, existentes, pedido, pendentes }) {
	const desmarcados = new Set(pedido.desmarcados);
	const usados = new Map();
	for (const p of pessoas) {
		p.vencimentos = r2(p.itens.reduce((s, i) => s + i.vencimento, 0));
		p.descontos = r2(p.itens.reduce((s, i) => s + i.desconto, 0));
		p.liquido = r2(p.vencimentos - p.descontos);
		p.substitui = [];
		const l = localizar(p, layout, indice, pedido.funcionarios[p.n]);
		p.colaborador = l.colaborador;
		p.escolhido = !!l.escolhido;
		p.motivo_funcionario = l.motivo || null;
		p.sugestoes = l.sugestoes || [];
		p.motivo = motivoDeFora(p, { existentes, decimo: pedido.decimo, modo: pedido.existentes });
		p.falta_funcionario = !!p.motivo && p.motivo === p.motivo_funcionario;
		if (!p.motivo) {
			const outro = usados.get(p.colaborador.codigo);
			if (outro) p.motivo = `O colaborador ${p.colaborador.nome} já está ligado a ${outro.nome} (linha ${outro.linha}).`;
			else if (!desmarcados.has(p.n)) usados.set(p.colaborador.codigo, p);
		}
		p.estado = p.motivo ? 'fora' : desmarcados.has(p.n) ? 'desmarcado' : p.substitui.length ? 'substitui' : 'importa';
	}
	const entram = pessoas.filter((p) => p.estado === 'importa' || p.estado === 'substitui');
	const bloqueantes = new Set(entram.flatMap((p) => p.sem_ligacao));
	return {
		entram,
		codigos: pendentes.map(({ chave, ...x }) => ({ ...x, bloqueia: bloqueantes.has(chave) })),
		bloqueado: bloqueantes.size > 0,
		resumo: {
			total: pessoas.length, entram: entram.length, substituem: entram.filter((p) => p.estado === 'substitui').length,
			fora: pessoas.filter((p) => p.estado === 'fora').length, desmarcados: pessoas.filter((p) => p.estado === 'desmarcado').length,
			sem_funcionario: pessoas.filter((p) => p.falta_funcionario).length,
			vencimentos: r2(entram.reduce((s, p) => s + p.vencimentos, 0)), descontos: r2(entram.reduce((s, p) => s + p.descontos, 0)), liquido: r2(entram.reduce((s, p) => s + p.liquido, 0)),
		},
	};
}

/** Impressão do que a prévia mostrou: a gravação só segue se der o mesmo resultado. */
function conferencia(competenciaFinal, decimo, entram) {
	const linhas = entram.map((p) => [p.n, p.colaborador.codigo, p.substitui, p.salario, p.base_irrf, p.itens.map((i) => [i.evento, i.vencimento, i.desconto])]);
	return crypto.createHash('sha256').update(JSON.stringify([competenciaFinal, decimo, linhas])).digest('hex');
}

/** Observação que identifica a importação (o estorno acha os holerites por ela). Até 200 caracteres. */
function observacao({ nome, sistema, competencia: comp, decimo, data, hora }) {
	return `Importação da Planilha ${nome.slice(0, 80)} (${sistema.slice(0, 30)}, ${decimo ? '13º salário ' : ''}${comp}) em ${data} ${hora}`.slice(0, 200);
}

module.exports = { TAMANHO_ARQUIVO, EXISTENTES, ehDecimo, ehImportado, chaveCodigo, lerPedido, sugestoes, indexar, localizar, ligarEventos, decidir, conferencia, observacao };
