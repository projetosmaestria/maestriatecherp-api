/*
 * Módulo fictício para os testes dos ganchos (utils/modulos_instalados.js e utils/extensoes_produto.js): não existe em
 * nenhum cliente. Mostra tudo o que um módulo pode registrar.
 */
const rotas = [];
const roteador = (nome) => {
	const r = (req, res) => res.json({ rota: nome });
	r.nome = nome;
	return r;
};

module.exports = {
	nome: 'exemplo',
	rotulo: 'Exemplo',
	rotas: () => ({ '/exemplo': roteador('exemplo') }),
	rotasSemJwt: () => ({ '/impressao/exemplo': roteador('impressao') }),
	parametrosEmpresa: {
		ler: (req, res) => res.json({ lido: true }),
		gravar: (req, res) => res.json({ gravado: req.body }),
	},
	produto: {
		colunaTeste: 'EXEMPLO_COR',
		campos: {
			exemplo_cor: { coluna: 'EXEMPLO_COR', tipo: 'texto', max: 20, padrao: 'azul' },
			exemplo_vitrine: { coluna: 'EXEMPLO_VITRINE', tipo: 'sn', padrao: 'N' },
		},
		rotulos: { exemplo_cor: 'Cor (Exemplo)', exemplo_vitrine: 'Na vitrine (Exemplo)' },
		conferir(dados, problemas) {
			if (dados.exemplo_cor !== undefined && !['azul', 'verde'].includes(dados.exemplo_cor)) problemas.push('Cor (Exemplo): escolha azul ou verde');
		},
		permissao: { codigo: '9999.02', mensagem: 'Sem a permissão 9999.02 do módulo Exemplo.' },
		filtros: {
			campos: { exemplo_cor: { rotulo: 'Cor (Exemplo)', grupo: 'Exemplo', tipo: 'texto', sql: "COALESCE(p.EXEMPLO_COR, 'azul')" } },
			colunas: async () => ({ exemplo_vitrine: { rotulo: 'Na vitrine (Exemplo)', grupo: 'Exemplo', tipo: 'sn', sql: "COALESCE(p.EXEMPLO_VITRINE, 'N')", permissao: '9999.01' } }),
		},
		estrutura: {
			colunas: { exemplo_opcao: 'EXEMPLO_OPCAO' },
			lerLinha(linha) { linha.exemplo_opcao = linha.exemplo_opcao ? String(linha.exemplo_opcao).trim() : ''; },
			conferir(linhas, contexto, problemas) {
				if (linhas.some((l) => l.exemplo_opcao) && contexto.dados && contexto.dados.exemplo_vitrine !== 'S') problemas.push('Opção (Exemplo) só em produto na vitrine');
			},
			semLista(contexto, problemas) {
				if (contexto.dados && contexto.dados.exemplo_vitrine === 'N' && contexto.atuais.some((a) => a.exemplo_opcao)) problemas.push('Opção (Exemplo) gravada sem vitrine');
			},
			textoLog: (l) => (l.exemplo_opcao ? ` [opção ${l.exemplo_opcao}]` : ''),
		},
	},
	_rotas: rotas,
};
